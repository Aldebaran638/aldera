// Per-host shared Edge/Chromium driven over CDP: one persistent profile (shared logins),
// pages owned by the session that opened them, human takeover per session.
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import fs from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {BrowserFiles,type Transfer} from "./files.mts";
import { WebSocket } from "ws";

export interface BrowserPageInfo { id: string; url: string; title: string; active: boolean; favicon?: string }
export interface BrowserState { pages: BrowserPageInfo[]; activeId?: string; controller: string }
interface PageEntry { id: string; sessionId: string; targetId: string; cdp: string; url: string; title: string; favicon?: string }
type Emit = (state: BrowserState) => void;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Phone-shaped viewport: pages lay out for the device they are watched on. */
const VIEW_W = 390, VIEW_H = 780;
/** Locate a Chromium binary: env override, installed Edge, then Playwright cache and system paths. */
export function findChrome(): string | undefined {
	if (process.env.CHROME_BIN && existsSync(process.env.CHROME_BIN)) return process.env.CHROME_BIN;
	const edge = [
		path.join(homedir(), ".local/opt/microsoft-edge/msedge/msedge"),
		"/opt/microsoft/msedge/msedge",
		"/usr/bin/microsoft-edge-stable",
	].find((p) => existsSync(p));
	if (edge) return edge;
	const base = path.join(homedir(), ".cache/ms-playwright");
	try {
		const dirs = readdirSync(base).filter((d) => d.startsWith("chromium-") && !d.includes("headless")).sort().reverse();
		for (const d of dirs) {
			const p = path.join(base, d, "chrome-linux64/chrome");
			if (existsSync(p)) return p;
		}
	} catch { /* no cache */ }
	return ["/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome"].find((p) => existsSync(p));
}

export const browserProfileDir = () =>
	process.env.PI_MOBILE_BROWSER_PROFILE ?? path.join(homedir(), ".pi-mobile/browser/profile");

// Edge account sign-in lives on a browser-internal page; only a human takeover may open it.
const isEdgeSettings = (url: string) => url === "edge://settings/profiles";
// Remote browsers have no local platform authenticator; Microsoft passkey prompts loop on Linux Edge.
// Let the standard web login fall back to password, email code or an authenticator app instead.
const LOGIN_HELP_SCRIPT = `(() => {
  try {
    if (!/(^|\\.)(login\\.live\\.com|login\\.microsoftonline\\.com|login\\.microsoft\\.com|account\\.live\\.com)$/.test(location.hostname)) return;
    try { Object.defineProperty(window, "PublicKeyCredential", { value: undefined, configurable: true }); } catch {}
    try { Object.defineProperty(navigator, "credentials", { get() { return undefined; }, configurable: true }); } catch {}
  } catch {}
})();`;
const signInHosts = new Set(["odc.officeapps.live.com", "login.live.com", "login.microsoftonline.com", "login.microsoft.com", "account.live.com"]);
function isEdgeSignInUrl(url: string) {
	try { return signInHosts.has(new URL(url).hostname); } catch { return false; }
}

export class BrowserHost {
	private child?: ChildProcess;
    onTransfer?: (session:string,client:string,id:string,event:Transfer)=>void;
    private files=new BrowserFiles(p=>this.pages.get(p.id)===p?this.controllers.get(p.sessionId):undefined,
        (p,client,event)=>this.onTransfer?.(p.sessionId,client,p.id,event));

    async upload(session:string,client:string,id:string,ticket:string,name:string,data:string){
        this.assertController(session,client);
        const p=this.page(session,id);
        if(this.activeBySession.get(session)!==id)throw Error('标签页已切换');
        await this.files.upload(p,client,ticket,name,data,(backendNodeId,file)=>this.send('DOM.setFileInputFiles',{backendNodeId,files:[file]},p.cdp));
    }

    private async popup(parent:PageEntry,targetId:string){
        if([...this.pages.values()].some(p=>p.targetId===targetId))return;
        const {sessionId:cdp}=await this.send('Target.attachToTarget',{targetId,flatten:true});
        await this.applyMobile(cdp);
        await this.send('Page.enable',{},cdp);
        const url=String(await this.send('Page.getFrameTree',{},cdp).then(t=>t.frameTree.frame.url));
        if(!this.pages.has(parent.id))return;
        const sessionId=parent.sessionId;
        const p:PageEntry={id:randomUUID(),sessionId,targetId,cdp,url,title:''};
        p.title=String(await this.evaluate(p,'document.title').catch(()=>''));
        this.pages.set(p.id,p);
        this.activeBySession.set(sessionId,p.id);
        this.saveState();this.push(sessionId);
    }
	private socket?: WebSocket;
	private seq = 0;
	private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
	private pages = new Map<string, PageEntry>();
	private activeBySession = new Map<string, string>();
	private controllers = new Map<string, string>(); // sessionId -> clientId holding takeover
	private pendingPopups = new Set<string>();
	private emitters = new Map<string, Emit>();
	private launching?: Promise<void>;
	/** Test seam: skip launching a real browser (unit tests for ownership rules). */
	readonly fake: boolean;

	constructor(fake = false) { this.fake = fake; }

	async restore(sessionId: string) {
        if (!this.fake && this.loadState()?.pages.some(p => p.sessionId === sessionId)) await this.ensure();
    }

    private async ensure() {
		if (this.launching) return this.launching;
		if (this.socket || this.fake) return;
		this.launching ??= this.launch().finally(() => { this.launching = undefined; });
		await this.launching;
	}

	/** Connect to the browser WebSocket; on adopt, reuse saved tabs, on spawn recreate them. */
	private async connect(wsUrl: string, mode: "adopt" | "spawn") {
		const socket = new WebSocket(wsUrl);
		this.socket = socket;
		socket.on("message", (data) => {
			let msg: any;
			try { msg = JSON.parse(String(data)); } catch { return; }
			if (msg.method) {
                const info=msg.params?.targetInfo;
                const p=[...this.pages.values()].find(p=>p.cdp===msg.sessionId||p.targetId===(info?.targetId??msg.params?.targetId));
                if(msg.method==='Target.targetCreated'&&info?.type==='page'&&info.openerId){
                    const parent=[...this.pages.values()].find(t=>t.targetId===info.openerId);
                    if(parent)void this.popup(parent,info.targetId).catch(()=>{});
                }else if(msg.method==='Target.targetInfoChanged'&&info?.type==='page'&&!p&&info.url&&isEdgeSignInUrl(info.url)){
                    // Edge opens account sign-in as an orphan page (no openerId); bind it to the session showing profile settings.
                    const owner=[...this.pages.values()].find(t=>isEdgeSettings(t.url)&&this.controllers.has(t.sessionId));
                    if(owner&&!this.pendingPopups.has(info.targetId)){
                        this.pendingPopups.add(info.targetId);
                        void this.popup(owner,info.targetId).finally(()=>this.pendingPopups.delete(info.targetId)).catch(()=>{});
                    }
                }else if(msg.method==='Target.targetDestroyed'&&p){
                    setTimeout(()=>{if(socket.readyState===WebSocket.OPEN&&this.pages.get(p.id)===p){this.removePage(p);this.saveState();this.push(p.sessionId)}},1000).unref();
                }else if(msg.method==='Target.targetInfoChanged'&&p&&info.url&&(p.url!==info.url||p.title!==info.title)){
                    p.url=info.url;p.title=info.title;this.saveState();this.push(p.sessionId);
                }else if(msg.method==='Page.fileChooserOpened'&&p)this.files.choose(p,msg.params.backendNodeId);
                else if(msg.method==='Page.frameNavigated'&&p&&!msg.params.frame.parentId)this.files.clear(p);
                else if(msg.method==='Browser.downloadWillBegin'){
                    const page=[...this.pages.values()].find(t=>t.targetId===msg.params.frameId);
                    if(page)this.files.begin(page,msg.params.guid,msg.params.suggestedFilename);
                }else if(msg.method==='Browser.downloadProgress'){
                    const {guid,state,receivedBytes}=msg.params;
                    void this.files.progress(guid,state,receivedBytes,()=>this.send('Browser.cancelDownload',{guid})).catch(()=>{});
                }
                return;
            }
            if (msg.id && this.pending.has(msg.id)) {
				const entry = this.pending.get(msg.id)!;
				this.pending.delete(msg.id);
				if (msg.error) entry.reject(new Error(msg.error.message ?? "CDP 命令失败"));
				else entry.resolve(msg.result ?? {});
			}
		});
		socket.on("close", () => { if (this.socket === socket) { this.socket = undefined; this.failPending(new Error("浏览器连接关闭")); } });
		await new Promise<void>((resolve, reject) => {
			socket.once("open", resolve);
			socket.once("error", () => reject(new Error("Chromium DevTools 连接失败")));
		});
		await this.send('Browser.setDownloadBehavior',{behavior:'allowAndName',downloadPath:await this.files.start(),eventsEnabled:true});
        const saved = this.loadState();
		const savedByTarget = new Map((saved?.pages ?? []).map((p) => [p.targetId, p]));
		if (mode === "adopt") {
			const { targetInfos } = await this.send("Target.getTargets").catch(() => ({ targetInfos: [] as any[] }));
		for (const t of targetInfos ?? []) {
			if (t.type !== "page" && !(t.type === "browser_ui" && isEdgeSettings(t.url || ""))) continue;
				const prev = savedByTarget.get(t.targetId);
				if (!prev) { await this.send("Target.closeTarget", { targetId: t.targetId }).catch(() => {}); continue; }
				const attached = await this.send("Target.attachToTarget", { targetId: t.targetId, flatten: true }).catch(() => undefined);
				if (!attached?.sessionId) continue;
				await this.applyMobile(attached.sessionId);
                await this.send("Page.enable", {}, attached.sessionId).catch(() => {});
				await this.send("Runtime.enable", {}, attached.sessionId).catch(() => {});
				this.pages.set(prev.id, {
					id: prev.id, sessionId: prev.sessionId, targetId: t.targetId, cdp: attached.sessionId,
					url: String(t.url || prev.url), title: String(t.title || prev.title), favicon: prev.favicon,
				});
				if (saved?.active?.[prev.sessionId] === prev.id) this.activeBySession.set(prev.sessionId, prev.id);
			}
		} else {
			for (const prev of saved?.pages ?? []) {
				const startUrl = isEdgeSettings(prev.url) ? prev.url : "about:blank";
				const { targetId } = await this.send("Target.createTarget", { url: startUrl });
				const { sessionId: cdp } = await this.send("Target.attachToTarget", { targetId, flatten: true });
				await this.send("Page.enable", {}, cdp).catch(() => {});
				await this.send("Runtime.enable", {}, cdp).catch(() => {});
				await this.applyMobile(cdp);
				const entry: PageEntry = { id: prev.id, sessionId: prev.sessionId, targetId, cdp, url: startUrl, title: prev.title, favicon: prev.favicon };
				this.pages.set(entry.id, entry);
				if (isEdgeSettings(prev.url)) {
					await sleep(100);
					entry.title = String(await this.evaluate(entry, "document.title").catch(() => prev.title));
				} else if (prev.url && prev.url !== "about:blank") await this.navigate(entry, prev.url).catch(() => {});
				if (saved?.active?.[entry.sessionId] === entry.id) this.activeBySession.set(entry.sessionId, entry.id);
			}
		}
        await this.send('Target.setDiscoverTargets',{discover:true});
        this.saveState();
    }

    private async applyMobile(cdp: string) {
        await this.send('Page.setInterceptFileChooserDialog',{enabled:true},cdp);
        await this.send('Page.addScriptToEvaluateOnNewDocument',{source:LOGIN_HELP_SCRIPT},cdp).catch(()=>{});
		await this.send("Emulation.setDeviceMetricsOverride", { width: VIEW_W, height: VIEW_H, deviceScaleFactor: 2, mobile: true }, cdp).catch(() => {});
		await this.send("Emulation.setUserAgentOverride", { userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Mobile Safari/537.36", platform: "Android" }, cdp).catch(() => {});
	}

	/** Persist tab ownership + URLs inside the profile so a server restart keeps the pages. */
	private saveState() {
		if (this.fake) return;
		try {
			const file = path.join(browserProfileDir(), "pi-mobile-state.json");
			const data = JSON.stringify({
				pages: [...this.pages.values()].map(({ id, sessionId, targetId, url, title, favicon }) => ({ id, sessionId, targetId, url, title, favicon })),
				active: Object.fromEntries(this.activeBySession),
			});
			const tmp = `${file}.${process.pid}.tmp`;
			writeFileSync(tmp, data, { mode: 0o600 });
			renameSync(tmp, file);
		} catch { /* best effort */ }
	}

	private loadState(): { pages: Omit<PageEntry, "cdp">[]; active: Record<string, string> } | undefined {
		try {
			const raw = JSON.parse(readFileSync(path.join(browserProfileDir(), "pi-mobile-state.json"), "utf8"));
			if (!Array.isArray(raw?.pages)) return undefined;
			return raw;
		} catch { return undefined; }
	}

	/** Adopt a still-running browser from a previous server process instead of fighting its profile lock. */
	private async adopt(profile: string, requireEdge = false): Promise<boolean> {
		try {
			const port = Number((await fs.readFile(path.join(profile, "DevToolsActivePort"), "utf8")).split("\n")[0]);
			if (!port) return false;
			const version = await (await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(2000) })).json();
			if (!version?.webSocketDebuggerUrl) return false;
			if (requireEdge && !String(version.Browser ?? "").startsWith("Edg/")) {
				// Switch an older headless Chromium session over to Edge without losing saved tabs or cookies.
				await new Promise<void>((resolve) => {
					const ws = new WebSocket(version.webSocketDebuggerUrl);
					let done = false;
					const finish = () => { if (!done) { done = true; try { ws.terminate(); } catch { /* closed */ } resolve(); } };
					ws.once("open", () => ws.send(JSON.stringify({ id: 1, method: "Browser.close" })));
					ws.once("close", finish);
					ws.once("error", finish);
					setTimeout(finish, 2000).unref();
				});
				for (let i = 0; i < 50; i++) {
					try { await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(300) }); }
					catch { return false; }
					await sleep(100);
				}
				return false;
			}
			await this.connect(version.webSocketDebuggerUrl, "adopt");
			return true;
		} catch { return false; }
	}

	private async launch() {
		const profile = browserProfileDir();
		mkdirSync(profile, { recursive: true, mode: 0o700 });
		const chrome = findChrome();
		if (!chrome) throw new Error("未找到 Chromium 浏览器");
		const edge = path.basename(chrome).startsWith("msedge");
		if (await this.adopt(profile, edge)) return;
		const args = [
			...(edge ? [] : ["--headless"]), "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage",
			"--no-first-run", "--no-default-browser-check", "--hide-scrollbars", "--password-store=basic",
			"--remote-debugging-port=0", `--user-data-dir=${profile}`,
			`--window-size=${VIEW_W},${VIEW_H}`, "about:blank",
		];
		// Edge account sign-in needs a real window; keep it off the host desktop under a private X server.
		const xvfb = edge && existsSync("/usr/bin/xvfb-run");
		const child = spawn(xvfb ? "/usr/bin/xvfb-run" : chrome, xvfb ? ["-a", chrome, ...args] : args, { stdio: ["ignore", "ignore", "pipe"] });
		this.child = child;
		child.on("exit", () => { if (this.child === child) { this.socket = undefined; this.pages.clear(); this.activeBySession.clear(); } });
		// The port file may still hold the previous run's dead port; poll until the endpoint answers.
		const portFile = path.join(profile, "DevToolsActivePort");
		let version: any;
		for (let i = 0; i < 200 && !version; i++) {
			if (child.exitCode !== null) throw new Error("Chromium 提前退出");
			try {
				const first = (await fs.readFile(portFile, "utf8")).split("\n")[0]?.trim();
				if (first && /^\d+$/.test(first))
					version = await (await fetch(`http://127.0.0.1:${first}/json/version`, { signal: AbortSignal.timeout(400) })).json();
			} catch { /* not ready yet */ }
			if (!version) await sleep(100);
		}
		if (!version?.webSocketDebuggerUrl) throw new Error("Chromium 调试端口未就绪");
		await this.connect(version.webSocketDebuggerUrl, "spawn");
	}

	private send(method: string, params: Record<string, unknown> = {}, sessionId?: string, timeoutMs = 20000): Promise<any> {
		if (!this.socket) return Promise.reject(new Error("浏览器未启动"));
		const id = ++this.seq;
		const promise = new Promise<any>((resolve, reject) => {
			const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`浏览器命令超时：${method}`)); }, timeoutMs);
			this.pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
			this.socket!.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
		});
		// A stray late rejection (e.g. session closed by an adopter) must never crash the server process.
		promise.catch(() => {});
		return promise;
	}

	private failPending(error: Error) {
		for (const entry of this.pending.values()) entry.reject(error);
		this.pending.clear();
	}

	private page(sessionId: string, pageId?: string): PageEntry {
		const id = pageId ?? this.activeBySession.get(sessionId);
		const entry = id ? this.pages.get(id) : undefined;
		if (!entry || entry.sessionId !== sessionId) throw new Error("该会话没有这个标签页");
		return entry;
	}

	/** AI tools are refused while a human holds takeover for this session. */
	private assertAi(sessionId: string) {
		if (this.controllers.has(sessionId)) throw new Error("人工接管中：AI 不能操作浏览器。请等待用户交还。");
	}

	state(sessionId: string): BrowserState {
		const pages = [...this.pages.values()].filter((p) => p.sessionId === sessionId)
			.map((p) => ({ id: p.id, url: p.url, title: p.title, active: this.activeBySession.get(sessionId) === p.id, favicon: p.favicon }));
		return { pages, activeId: this.activeBySession.get(sessionId), controller: this.controllers.get(sessionId) ?? "ai" };
	}

	setEmitter(sessionId: string, emit?: Emit) { if (emit) this.emitters.set(sessionId, emit); else this.emitters.delete(sessionId); }
	private push(sessionId: string) { this.emitters.get(sessionId)?.(this.state(sessionId)); }

	async open(sessionId: string, url: string, pageId?: string): Promise<PageEntry> {
		this.assertAi(sessionId);
		return this.openPage(sessionId, url, pageId);
	}

	private async openPage(sessionId: string, url: string, pageId?: string, human = false): Promise<PageEntry> {
		validateUrl(url, human);
		await this.ensure();
		let entry = pageId ? this.page(sessionId, pageId) : undefined;
		if (!entry) {
			if (this.fake) {
				entry = { id: randomUUID(), sessionId, targetId: "fake", cdp: "fake", url, title: "" };
				this.pages.set(entry.id, entry);
			} else {
				const internal = isEdgeSettings(url);
				const { targetId } = await this.send("Target.createTarget", { url: internal ? url : "about:blank" });
				const { sessionId: cdp } = await this.send("Target.attachToTarget", { targetId, flatten: true });
				await this.send("Page.enable", {}, cdp);
				await this.send("Runtime.enable", {}, cdp);
				await this.applyMobile(cdp);
				entry = { id: randomUUID(), sessionId, targetId, cdp, url: internal ? url : "about:blank", title: "" };
				this.pages.set(entry.id, entry);
				if (internal) {
					await sleep(150);
					entry.title = String(await this.evaluate(entry, "document.title").catch(() => ""));
				}
			}
		}
		this.activeBySession.set(sessionId, entry.id);
		if (isEdgeSettings(url)) await this.navigateSettings(entry, url);
		else await this.navigate(entry, url);
		this.saveState();
		this.push(sessionId);
		return entry;
	}

	/** Swap to a fresh target; browser-internal pages cannot keep the original target id across navigation. */
	private async replaceTarget(entry: PageEntry, startUrl: string) {
		const previous = entry.targetId;
		const { targetId } = await this.send("Target.createTarget", { url: startUrl });
		const { sessionId: cdp } = await this.send("Target.attachToTarget", { targetId, flatten: true });
		await this.send("Page.enable", {}, cdp);
		await this.send("Runtime.enable", {}, cdp);
		await this.applyMobile(cdp);
		entry.targetId = targetId;
		entry.cdp = cdp;
		entry.url = startUrl;
		entry.title = "";
		entry.favicon = undefined;
		await this.send("Target.closeTarget", { targetId: previous }).catch(() => {});
	}

	private async navigateSettings(entry: PageEntry, url: string) {
		if (this.fake) { entry.url = url; return; }
		if (entry.url === url) return;
		await this.replaceTarget(entry, url);
		await sleep(150);
		entry.title = String(await this.evaluate(entry, "document.title").catch(() => ""));
	}

	async close(sessionId: string, pageId?: string) {
		this.assertAi(sessionId);
		await this.closePage(sessionId, pageId);
	}

	private async closePage(sessionId: string, pageId?: string) {
		const entry = this.page(sessionId, pageId);
		this.removePage(entry);
        if (!this.fake) await this.send("Target.closeTarget", { targetId: entry.targetId }).catch(() => {});
        this.saveState();this.push(sessionId);
    }

    private removePage(entry:PageEntry){
        this.files.clear(entry);
        const sessionId=entry.sessionId;
        this.pages.delete(entry.id);
		if (this.activeBySession.get(sessionId) === entry.id) {
			const rest = [...this.pages.values()].filter((p) => p.sessionId === sessionId).at(-1);
			if (rest) this.activeBySession.set(sessionId, rest.id); else this.activeBySession.delete(sessionId);
		}

	}

	activateSync(sessionId: string, pageId: string, clientId?: string) {
        if (clientId === undefined) this.assertAi(sessionId);
        else this.assertController(sessionId, clientId);
		this.page(sessionId, pageId);
		this.activeBySession.set(sessionId, pageId);
		this.saveState();
		this.push(sessionId);
	}

	list(sessionId: string) { return this.state(sessionId).pages; }

	private async navigate(entry: PageEntry, url: string) {
		if (this.fake) { entry.url = url; return; }
		// Edge 159 drops the Page.navigate reply when a startup script is registered, though navigation still runs.
		const before = String(await this.evaluate(entry, "location.href").catch(() => entry.url));
		void this.send("Page.navigate", { url }, entry.cdp, 1000).catch(() => {});
		let navigated = before === url;
		for (let i = 0; i < 120; i++) {
			await sleep(100);
			try {
				const state = JSON.parse(String(await this.evaluate(entry, `JSON.stringify({ href: location.href, ready: document.readyState })`)));
				if (state.href !== before || state.ready !== "complete") navigated = true;
				if (navigated && state.ready === "complete") break;
				if (before === url && i >= 10) break;
			} catch { /* document is being replaced */ }
		}
		entry.url = String(await this.evaluate(entry, "location.href").catch(() => url));
		entry.title = String(await this.evaluate(entry, "document.title").catch(() => ""));
		entry.favicon = await this.faviconOf(entry);
	}

	/** Site icon from the page's link tag, falling back to the origin's /favicon.ico. */
	private async faviconOf(entry: PageEntry): Promise<string | undefined> {
		try {
			const href = await this.evaluate(entry, `document.querySelector('link[rel~="icon"]')?.href || ""`);
			if (href) return String(href);
			const origin = new URL(entry.url).origin;
			return origin.startsWith("http") ? `${origin}/favicon.ico` : undefined;
		} catch { return undefined; }
	}

	private async evaluate(entry: PageEntry, expression: string): Promise<any> {
		const r = await this.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, userGesture: true }, entry.cdp);
		if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text ?? "页面脚本错误");
		return r.result?.value;
	}

	/** Visible interactive elements with stable refs for one snapshot; passwords are masked. */
	async snapshot(sessionId: string, pageId?: string): Promise<Record<string, unknown>> {
		this.assertAi(sessionId);
		const entry = this.page(sessionId, pageId);
		if (this.fake) return { url: entry.url, title: entry.title, text: "", elements: [] };
		const data = await this.evaluate(entry, `(() => {
			const els = [...document.querySelectorAll('a[href],button,input,select,textarea,[role="button"],[role="link"],[role="checkbox"],[role="radio"],[contenteditable="true"]')];
			const out = [];
			for (const el of els) {
				const r = el.getBoundingClientRect();
				if (r.width === 0 || r.height === 0 || el.closest('[aria-hidden="true"]')) continue;
				const ref = 'r' + (out.length + 1);
				el.setAttribute('data-pm-ref', ref);
				out.push({
					ref, tag: el.tagName.toLowerCase(),
					type: el.getAttribute('type') || undefined,
					label: (el.getAttribute('aria-label') || el.placeholder || el.name || (el.type === 'password' ? '' : el.value) || '').slice(0, 80),
					text: (el.innerText || el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 120),
					href: el.href && el.tagName === 'A' ? el.href.slice(0, 300) : undefined,
					checked: 'checked' in el ? !!el.checked : undefined,
					value: el.tagName === 'INPUT' && el.type === 'password' ? undefined : ('value' in el ? String(el.value).slice(0, 80) : undefined),
				});
				if (out.length >= 120) break;
			}
			return { title: document.title, url: location.href, text: (document.body?.innerText ?? '').replace(/\\n{3,}/g, '\\n\\n').slice(0, 6000), elements: out };
		})()`);
		entry.url = data.url; entry.title = data.title;
		this.saveState();
		this.push(sessionId);
		return data;
	}

	private async center(entry: PageEntry, ref: string): Promise<{ x: number; y: number }> {
		const pt = await this.evaluate(entry, `(() => { const el = document.querySelector('[data-pm-ref="${ref}"]'); if (!el) return null; el.scrollIntoView({block:'center'}); const r = el.getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2}; })()`);
		if (!pt) throw new Error(`元素 ${ref} 已失效，请重新 snapshot`);
		return pt;
	}

	async click(sessionId: string, ref: string, pageId?: string) {
		this.assertAi(sessionId);
		const entry = this.page(sessionId, pageId);
		if (this.fake) return { clicked: ref };
		const { x, y } = await this.center(entry, ref);
		await this.mouse(entry, "mousePressed", x, y, "left", 1);
		await this.mouse(entry, "mouseReleased", x, y, "left", 1);
		await sleep(300);
		return this.snapshot(sessionId, entry.id);
	}

	async fill(sessionId: string, ref: string, text: string, pageId?: string) {
		this.assertAi(sessionId);
		const entry = this.page(sessionId, pageId);
		if (this.fake) return { filled: ref };
		await this.evaluate(entry, `(() => { const el = document.querySelector('[data-pm-ref="${ref}"]'); if (!el) throw new Error('元素已失效'); el.focus(); if ('select' in el) el.select?.(); })()`);
		await this.send("Input.insertText", { text }, entry.cdp);
		await sleep(200);
		return this.snapshot(sessionId, entry.id);
	}

	async press(sessionId: string, key: string, pageId?: string) {
		this.assertAi(sessionId);
		const entry = this.page(sessionId, pageId);
		if (this.fake) return { pressed: key };
		const special: Record<string, [string, number]> = { Enter: ["Enter", 13], Tab: ["Tab", 9], Escape: ["Escape", 27], Backspace: ["Backspace", 8], ArrowDown: ["ArrowDown", 40], ArrowUp: ["ArrowUp", 38], ArrowLeft: ["ArrowLeft", 37], ArrowRight: ["ArrowRight", 39], " ": [" ", 32] };
		const [k, code] = special[key] ?? [key, key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0];
		await this.send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code: k, windowsVirtualKeyCode: code }, entry.cdp);
		await this.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code: k, windowsVirtualKeyCode: code }, entry.cdp);
		await sleep(200);
		return this.snapshot(sessionId, entry.id);
	}

	async scroll(sessionId: string, direction: "up" | "down", amount = 600, pageId?: string) {
		this.assertAi(sessionId);
		const entry = this.page(sessionId, pageId);
		if (!this.fake) await this.evaluate(entry, `window.scrollBy(0, ${direction === "down" ? amount : -amount})`);
		return { scrolled: direction };
	}

	async waitFor(sessionId: string, text?: string, timeoutMs = 10000, pageId?: string) {
		this.assertAi(sessionId);
		const entry = this.page(sessionId, pageId);
		const deadline = Date.now() + Math.min(timeoutMs, 30000);
		while (Date.now() < deadline) {
			if (this.fake) return { found: text };
			const ok = text
				? await this.evaluate(entry, `(document.body?.innerText ?? '').includes(${JSON.stringify(text)})`).catch(() => false)
				: await this.evaluate(entry, "document.readyState").catch(() => "") === "complete";
			if (ok) return { found: text ?? "complete" };
			await sleep(250);
		}
		throw new Error(text ? `等待超时：页面未出现「${text}」` : "等待页面加载超时");
	}

	/** Screenshot of the active page; null while a human holds takeover (AI must not peek). */
	async screenshot(sessionId: string, pageId?: string): Promise<string | null> {
		this.assertAi(sessionId);
		const entry = this.page(sessionId, pageId);
		if (this.fake) return "";
		const r = await this.send("Page.captureScreenshot", { format: "jpeg", quality: 60, captureBeyondViewport: false }, entry.cdp);
		return String(r.data ?? "");
	}

	// ---- human takeover + live frames (not AI-guarded; guarded by controller token) ----
	takeover(sessionId: string, clientId: string) {
		const current = this.controllers.get(sessionId);
		if (current && current !== clientId) throw new Error("已有其他设备接管中");
		this.controllers.set(sessionId, clientId);
		this.push(sessionId);
		return this.state(sessionId);
	}

	release(sessionId: string, _clientId: string) {
		if (!this.controllers.has(sessionId)) return this.state(sessionId);
		this.assertController(sessionId, _clientId);
		for (const p of this.pages.values()) if(p.sessionId===sessionId)this.files.clear(p);
		this.controllers.delete(sessionId);
		this.push(sessionId);
		return this.state(sessionId);
	}

	async humanOpen(sessionId: string, clientId: string, url: string) {
		this.assertController(sessionId, clientId);
		return this.openPage(sessionId, url, undefined, true);
	}

	async humanNavigate(sessionId: string, clientId: string, url: string, pageId?: string) {
		this.assertController(sessionId, clientId);
		validateUrl(url, true);
		const entry = this.page(sessionId, pageId);
		if (isEdgeSettings(url)) await this.navigateSettings(entry, url);
		else if (!this.fake && isEdgeSettings(entry.url)) {
			await this.replaceTarget(entry, "about:blank");
			await this.navigate(entry, url);
		} else await this.navigate(entry, url);
		this.saveState();
		this.push(sessionId);
	}

	async humanClose(sessionId: string, clientId: string, pageId?: string) {
        this.assertController(sessionId,clientId);
        await this.closePage(sessionId,pageId);
    }

    async humanCopy(sessionId: string, clientId: string, pageId?: string) {
		this.assertController(sessionId, clientId);
		const entry = this.page(sessionId, pageId);
		return String(await this.evaluate(entry, `(() => {
            const el = document.activeElement;
            if (el?.type === 'password') return '';
            if (el?.selectionStart != null) return el.value.slice(el.selectionStart, el.selectionEnd).slice(0, 65536);
            return (window.getSelection()?.toString() ?? '').slice(0,65536);
        })()`).catch(() => ""));
	}
	async humanReload(sessionId: string, clientId: string, pageId?: string) {
		this.assertController(sessionId, clientId);
		const entry = this.page(sessionId, pageId);
		await this.send("Page.reload", {}, entry.cdp);
		this.push(sessionId);
	}

	async humanHistory(sessionId: string, clientId: string, direction: "back" | "forward", pageId?: string) {
		this.assertController(sessionId, clientId);
		const entry = this.page(sessionId, pageId);
		const history = await this.send("Page.getNavigationHistory", {}, entry.cdp);
		const index = Number(history.currentIndex) + (direction === "back" ? -1 : 1);
		const item = history.entries?.[index];
		if (!item) return;
		await this.send("Page.navigateToHistoryEntry", {entryId: item.id}, entry.cdp);
		entry.url = String(item.url ?? entry.url);
		this.saveState();
		this.push(sessionId);
	}

	private assertController(sessionId: string, clientId: string) {
		if (this.controllers.get(sessionId) !== clientId) throw new Error("未接管或接管已失效");
	}


	disconnect(clientId: string) {
		for (const [sessionId, owner] of this.controllers) {
			if (owner !== clientId) continue;
			this.release(sessionId,clientId);
		}
	}

	/** One jpeg frame of the session's active page, or null if none. */
	// Return only normalized geometry so touch can synchronously summon the local IME.
    async fields(sessionId:string,clientId:string,id:string){
        if(this.controllers.get(sessionId)!==clientId||this.activeBySession.get(sessionId)!==id)return [];
        const entry=this.page(sessionId,id);
        return this.evaluate(entry,`Array.from(document.querySelectorAll('input,textarea,[contenteditable=true]')).filter(el=>
            !el.disabled&&!el.readOnly&&(el.isContentEditable||el.tagName==='TEXTAREA'||['text','number','email','tel','password','url','search'].includes(el.type))
        ).map(el=>el.getBoundingClientRect()).filter(r=>r.width&&r.height&&r.bottom>0&&r.top<innerHeight).slice(0,128).map(r=>[r.left/innerWidth,r.top/innerHeight,r.right/innerWidth,r.bottom/innerHeight])`).catch(()=>[]);
    }

    async frame(sessionId: string): Promise<string | null> {
		const id = this.activeBySession.get(sessionId);
		const entry = id ? this.pages.get(id) : undefined;
		if (!entry || this.fake) return null;
		const r = await this.send("Page.captureScreenshot", {
			format: "jpeg", quality: 45, captureBeyondViewport: false,
			clip: { x: 0, y: 0, width: VIEW_W, height: VIEW_H, scale: 0.8 },
		}, entry.cdp).catch(() => null);
		return r ? String(r.data ?? "") || null : null;
	}

	/** Human input: normalized coords (0–1 of the phone viewport) or text/key. */
	async humanInput(sessionId: string, clientId: string, input: { kind: string; x?: number; y?: number; dx?: number; dy?: number; text?: string; key?: string; button?: "left" | "right" }) {
		if (this.controllers.get(sessionId) !== clientId) throw new Error("未接管或接管已失效");
		const entry = this.page(sessionId);
		if (this.fake) return;
		if (input.kind === "selectAll") {
            await this.evaluate(entry, `document.execCommand("selectAll")`);
        } else if (input.kind === "mouseDown" || input.kind === "mouseUp" || input.kind === "mouseMove") {
			const x = (input.x ?? 0) * VIEW_W, y = (input.y ?? 0) * VIEW_H;
			await this.mouse(entry, input.kind === "mouseDown" ? "mousePressed" : input.kind === "mouseUp" ? "mouseReleased" : "mouseMoved", x, y, input.button ?? "left", 1);
		} else if (input.kind === "click") {
			const x = (input.x ?? 0) * VIEW_W, y = (input.y ?? 0) * VIEW_H;
			await this.mouse(entry, "mousePressed", x, y, input.button ?? "left", 1);
			await this.mouse(entry, "mouseReleased", x, y, input.button ?? "left", 1);
		} else if (input.kind === "wheel") {
			await this.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: Number.isFinite(input.x) ? input.x! * VIEW_W : VIEW_W/2, y: Number.isFinite(input.y) ? input.y! * VIEW_H : VIEW_H/2, deltaX: (input.dx ?? 0) * 600, deltaY: (input.dy ?? 0) * 600 }, entry.cdp);
		} else if (input.kind === "text") {
			await this.send("Input.insertText", { text: input.text ?? "" }, entry.cdp);
		} else if (input.kind === "key") {
			const key = input.key ?? "Enter";
            const codes:Record<string,number> = {Enter:13,Tab:9,Backspace:8,Delete:46,ArrowLeft:37,ArrowUp:38,ArrowRight:39,ArrowDown:40,PageUp:33,PageDown:34,Home:36,End:35};
			await this.send("Input.dispatchKeyEvent", { type: "keyDown", key, windowsVirtualKeyCode: codes[key], text: key === "Enter" ? "\r" : key.length === 1 ? key : undefined }, entry.cdp);
			await this.send("Input.dispatchKeyEvent", { type: "keyUp", key }, entry.cdp);
		}
		if (!["click","mouseUp","key"].includes(input.kind)) return;
        const next = String(await this.evaluate(entry, "location.href").catch(() => entry.url));
        if (next === entry.url) return;
        entry.url = next;
		this.saveState();
		this.push(sessionId);
	}

	private async mouse(entry: PageEntry, type: string, x: number, y: number, button: string, clickCount: number) {
		await this.send("Input.dispatchMouseEvent", { type, x, y, button, buttons: type === "mouseReleased" ? 0 : button === "right" ? 2 : 1, clickCount }, entry.cdp);
	}

	async shutdown() {
		if (!this.fake) {
			// Browser.close ends Chromium even when adopted (no child handle); saved tab state stays for next launch.
			await this.send("Browser.close").catch(() => {});
			// Give Chromium time to flush cookies/localStorage before terminating the child.
			await sleep(1200);
		}
		for (const t of new Set([...this.pages.values()].map((p) => p.targetId))) {
			if (!this.fake) await this.send("Target.closeTarget", { targetId: t }).catch(() => {});
		}
		this.pages.clear();
		this.socket?.close();
		this.child?.kill("SIGTERM");
	}
}

function validateUrl(url: string, human = false) {
	let u: URL;
	try { u = new URL(url); } catch { throw new Error(`网址无效：${url}`); }
	if (human && isEdgeSettings(url)) return;
	if (!["http:", "https:", "about:"].includes(u.protocol)) throw new Error("只允许 http/https 网址");
}

/** Local legacy implementation; only used as fallback while the browser plugin is absent. */
export const localBrowserHost = new BrowserHost();
