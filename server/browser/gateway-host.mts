// Gateway-backed browser service when the browser plugin is active; local BrowserHost stays as fallback.
import { randomUUID } from "node:crypto";
import { WebSocket } from "ws";
import type { Endpoint } from "../plugins/channel.mts";
import { plugins } from "../plugins/runtime.mts";

type Connection = { endpoint: Endpoint; token: string };
type Page = { id: string; url: string; title: string; active: boolean };
type Emit = (state: { pages: Page[]; activeId?: string; controller: string }) => void;
type Transfer = { kind: "choose"; ticket: string } | { kind: "download"; name: string; data: string } | { kind: "error"; message: string };
type Session = {
  gw: string;
  viewport: { width: number; height: number };
  pages: Page[];
  activeId?: string;
  controllerToken?: string;
  owner?: string;
  frame?: string;
  ws?: WebSocket;
  streamReady?: Promise<void>;
  emitter?: Emit;
  chooser?: { ticket: string; backendNodeId: number };
  seenDownloads: Set<string>;
  downloadTimer?: ReturnType<typeof setInterval>;
};

export class GatewayBrowserHost {
  onTransfer?: (session: string, client: string, pageId: string, event: Transfer) => void;
  private sessions = new Map<string, Session>();
  private readonly connection: () => Connection | undefined;

  constructor(connection: () => Connection | undefined = () => plugins.connection("browser")) {
    this.connection = connection;
  }

  available() { return !!this.connection(); }

  state(sessionId: string) {
    const s = this.sessions.get(sessionId);
    return { pages: s?.pages ?? [], ...(s?.activeId ? { activeId: s.activeId } : {}), controller: s?.owner ?? "ai" };
  }

  setEmitter(sessionId: string, emit?: Emit) {
    const s = this.sessions.get(sessionId);
    if (s) s.emitter = emit;
    else if (emit) {
      // Emitter arrives before restore/first operation; keep pending under a light placeholder.
      const pending = this.pendingEmitters;
      if (emit) pending.set(sessionId, emit); else pending.delete(sessionId);
    }
    if (!emit) this.pendingEmitters.delete(sessionId);
  }
  private pendingEmitters = new Map<string, Emit>();

  private conn() {
    const c = this.connection();
    if (!c) throw new Error("浏览器插件未连接网关");
    return c;
  }

  private async api<T = any>(s: Session | undefined, path: string, init: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
    const c = this.conn();
    if (c.endpoint.transport !== "http") throw new Error("浏览器插件需要 HTTP 网关");
    const headers: Record<string, string> = { authorization: `Bearer ${c.token}` };
    if (init.body !== undefined) headers["content-type"] = "application/json";
    const res = await fetch(`${c.endpoint.origin}${path}`, {
      method: init.method ?? "GET",
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: init.signal,
    });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error?.message ?? `网关请求失败 (${res.status})`);
    void s;
    return data as T;
  }

  private async ensureSession(sessionId: string): Promise<Session> {
    const existing = this.sessions.get(sessionId);
    if (existing) return existing;
    const label = `plugin:${`aldera:${sessionId}`.slice(0, 40)}`;
    const list = await this.api<{ sessions: { id: string; label: string | null }[] }>(undefined, "/api/v1/sessions");
    let gw = list.sessions.find((s) => s.label === label)?.id;
    if (!gw) gw = (await this.api(undefined, "/api/v1/sessions", { method: "POST", body: { label } })).session.id as string;
    const cfg = await this.api<{ settings: { viewport: { width: number; height: number } } }>(undefined, "/api/v1/config");
    const s: Session = {
      gw,
      viewport: { width: cfg.settings.viewport.width, height: cfg.settings.viewport.height },
      pages: [], seenDownloads: new Set(),
    };
    const pending = this.pendingEmitters.get(sessionId);
    if (pending) s.emitter = pending;
    this.sessions.set(sessionId, s);
    await this.sync(sessionId, s);
    return s;
  }

  private async sync(sessionId: string, s: Session, emit = true): Promise<void> {
    const detail = await this.api<any>(s, `/api/v1/sessions/${encodeURIComponent(s.gw)}`);
    const session = detail.session;
    s.pages = (session.tabs ?? []).map((t: any) => ({ id: t.id, url: t.url, title: t.title, active: Boolean(t.active) }));
    const previous = s.activeId;
    s.activeId = s.pages.find((p) => p.active)?.id ?? session.activeTab?.id;
    if (previous !== s.activeId) s.chooser = undefined;
    if (session.controller?.mode === "ai") { s.owner = undefined; s.controllerToken = undefined; }
    if (emit) s.emitter?.(this.state(sessionId));
  }

  private async ensureStream(sessionId: string, s: Session): Promise<void> {
    if (s.ws && s.ws.readyState === WebSocket.OPEN) return s.streamReady;
    if (s.streamReady) return s.streamReady;
    const c = this.conn();
    if (c.endpoint.transport !== "http") return;
    const url = `${c.endpoint.origin.replace(/^http/, "ws")}/api/v1/sessions/${encodeURIComponent(s.gw)}/stream?token=${encodeURIComponent(c.token)}`;
    const ws = new WebSocket(url, { perMessageDeflate: false });
    s.ws = ws;
    s.streamReady = new Promise<void>((resolve, reject) => {
      ws.once("open", () => resolve());
      ws.once("error", () => reject(new Error("浏览器网关流连接失败")));
    });
    ws.on("message", (raw) => {
      let msg: any;
      try { msg = JSON.parse(String(raw)); } catch { return; }
      if (msg.type === "frame" && typeof msg.data === "string") s.frame = msg.data;
      else if (msg.type === "file_chooser" && Number.isInteger(msg.backendNodeId)) {
        const ticket = randomUUID();
        s.chooser = { ticket, backendNodeId: msg.backendNodeId };
        if (s.owner) this.onTransfer?.(sessionId, s.owner, s.activeId ?? "", { kind: "choose", ticket });
      } else if (msg.type === "controller" && msg.state) {
        if (msg.state.mode === "ai") { s.owner = undefined; s.controllerToken = undefined; s.emitter?.(this.state(sessionId)); }
      }
    });
    ws.on("close", () => { if (s.ws === ws) { s.ws = undefined; s.streamReady = undefined; } });
    if (s.controllerToken) {
      await s.streamReady;
      ws.send(JSON.stringify({ type: "controller", token: s.controllerToken }));
    }
    if (!s.downloadTimer) {
      s.downloadTimer = setInterval(() => { void this.pollDownloads(sessionId, s).catch(() => undefined); }, 1500);
      s.downloadTimer.unref?.();
    }
    return s.streamReady;
  }

  private async pollDownloads(sessionId: string, s: Session) {
    const owner = s.owner, controller = s.controllerToken;
    if (!owner || !controller) return;
    const detail = await this.api<any>(s, `/api/v1/sessions/${encodeURIComponent(s.gw)}`);
    if (owner !== s.owner || controller !== s.controllerToken) return;
    // Browser-created popups and page-initiated navigation do not pass through a Mobile command.
    const tabs: Page[] = detail.session.tabs;
    if (tabs.length !== s.pages.length || tabs.some((tab, i) => {
      const known = s.pages[i];
      return !known || tab.id !== known.id || tab.active !== known.active || tab.url !== known.url || tab.title !== known.title;
    })) await this.sync(sessionId, s);
    if (owner !== s.owner || controller !== s.controllerToken) return;
    for (const d of detail.session.downloads ?? []) {
      if (s.seenDownloads.has(d.downloadId)) continue;
      s.seenDownloads.add(d.downloadId);
      const c = this.conn();
      if (c.endpoint.transport !== "http") continue;
      const res = await fetch(`${c.endpoint.origin}${d.contentPath}`, { headers: { authorization: `Bearer ${c.token}` } });
      if (!res.ok) continue;
      const data = Buffer.from(await res.arrayBuffer()).toString("base64");
      if (s.owner !== owner || s.controllerToken !== controller) return;
      this.onTransfer?.(sessionId, owner, s.activeId ?? "", { kind: "download", name: d.filename, data });
    }
  }

  async restore(sessionId: string) {
    const s = await this.ensureSession(sessionId);
    await this.ensureStream(sessionId, s).catch(() => undefined);
    await this.sync(sessionId, s);
  }

  async takeover(sessionId: string, clientId: string) {
    const s = await this.ensureSession(sessionId);
    await this.ensureStream(sessionId, s);
    const detail = await this.api<{session:{downloads:{downloadId:string}[]}}>(s, `/api/v1/sessions/${encodeURIComponent(s.gw)}`);
    const res = await this.api<{controllerToken:string}>(s, `/api/v1/sessions/${encodeURIComponent(s.gw)}/takeover`, { method: "POST", body: {} });
    // A new controller must not receive files left by an earlier controller.
    for (const download of detail.session.downloads ?? []) s.seenDownloads.add(download.downloadId);
    s.chooser = undefined;
    s.controllerToken = res.controllerToken;
    s.owner = clientId;
    s.ws?.send(JSON.stringify({ type: "controller", token: res.controllerToken }));
    s.emitter?.(this.state(sessionId));
  }

  async release(sessionId: string, clientId: string) {
    const s = await this.ensureSession(sessionId);
    if (s.owner !== clientId || !s.controllerToken) return;
    await this.api(s, `/api/v1/sessions/${encodeURIComponent(s.gw)}/release`, { method: "POST", body: { controllerToken: s.controllerToken } });
    s.owner = undefined;
    s.chooser = undefined;
    s.controllerToken = undefined;
    s.emitter?.(this.state(sessionId));
  }

  disconnect(clientId: string) {
    for (const [sid, s] of this.sessions) if (s.owner === clientId) void this.release(sid, clientId).catch(() => undefined);
  }

  private async human(sessionId: string, clientId: string, path: string, body: Record<string, unknown> = {}) {
    const s = await this.ensureSession(sessionId);
    if (s.owner !== clientId || !s.controllerToken) throw new Error("未接管或接管已失效");
    const res = await this.api(s, `/api/v1/sessions/${encodeURIComponent(s.gw)}/human/${path}`, { method: "POST", body: { controllerToken: s.controllerToken, ...body } });
    if (path !== "copy" && path !== "upload") await this.sync(sessionId, s).catch(() => undefined);
    return res;
  }
  humanOpen(sessionId: string, clientId: string, url: string) { return this.human(sessionId, clientId, "tabs", { url }); }
  humanNavigate(sessionId: string, clientId: string, url: string, pageId?: string) { return this.human(sessionId, clientId, "navigate", { url, ...(pageId ? { tabId: pageId } : {}) }); }
  humanClose(sessionId: string, clientId: string, pageId?: string) {
    if (!pageId) throw new Error("缺少标签页");
    return this.human(sessionId, clientId, `tabs/${encodeURIComponent(pageId)}/close`);
  }
  async humanCopy(sessionId: string, clientId: string, _pageId?: string) { return String((await this.human(sessionId, clientId, "copy")).text ?? ""); }
  humanReload(sessionId: string, clientId: string, pageId?: string) { return this.human(sessionId, clientId, "history", { action: "reload", ...(pageId ? { tabId: pageId } : {}) }); }
  humanHistory(sessionId: string, clientId: string, direction: "back" | "forward", pageId?: string) { return this.human(sessionId, clientId, "history", { action: direction, ...(pageId ? { tabId: pageId } : {}) }); }
  humanCopyAction(sessionId: string, clientId: string, pageId?: string) { return this.humanCopy(sessionId, clientId, pageId); }

  async humanInput(sessionId: string, clientId: string, input: { kind: string; x?: number; y?: number; dx?: number; dy?: number; text?: string; key?: string; button?: "left" | "right" }) {
    const s = await this.ensureSession(sessionId);
    if (s.owner !== clientId || !s.controllerToken) throw new Error("未接管或接管已失效");
    await this.ensureStream(sessionId, s);
    const ws = s.ws!;
    const send = (msg: unknown) => ws.send(JSON.stringify(msg));
    const x = (input.x ?? 0) * s.viewport.width, y = (input.y ?? 0) * s.viewport.height;
    if (["click", "mouseDown", "mouseUp", "mouseMove"].includes(input.kind)) {
      const type = input.kind === "mouseDown" ? "mousePressed" : input.kind === "mouseUp" ? "mouseReleased" : input.kind === "mouseMove" ? "mouseMoved" : "click";
      const button = input.button ?? "left";
      if (type === "click") {
        send({ type: "input_mouse", eventType: "mousePressed", x, y, button, clickCount: 1 });
        send({ type: "input_mouse", eventType: "mouseReleased", x, y, button, clickCount: 1 });
      } else send({ type: "input_mouse", eventType: type, x, y, button, clickCount: 1 });
    } else if (input.kind === "wheel") {
      send({ type: "input_mouse", eventType: "mouseWheel", x, y, button: "none", clickCount: 1, deltaX: (input.dx ?? 0) * 600, deltaY: (input.dy ?? 0) * 600 });
    } else if (input.kind === "text") {
      for (const ch of Array.from(input.text ?? "")) {
        send({ type: "input_keyboard", eventType: "keyDown", key: ch, text: ch });
        send({ type: "input_keyboard", eventType: "keyUp", key: ch });
      }
    } else if (input.kind === "key") {
      const key = input.key ?? "Enter";
      send({ type: "input_keyboard", eventType: "keyDown", key });
      send({ type: "input_keyboard", eventType: "keyUp", key });
    } else if (input.kind === "selectAll") {
      await this.human(sessionId, clientId, "select-all", { tabId: s.activeId });
    }
  }

  async frame(sessionId: string) {
    const s = await this.ensureSession(sessionId);
    if (s.controllerToken) await this.ensureStream(sessionId, s).catch(() => undefined);
    return s.frame ?? null;
  }

  async fields(sessionId: string, clientId: string, pageId: string) {
    const s = this.sessions.get(sessionId);
    const controllerToken = s?.controllerToken;
    if (!s || !controllerToken || s.owner !== clientId || s.activeId !== pageId) return [];
    const result = await this.api<{ fields: [number, number, number, number][] }>(s, `/api/v1/sessions/${encodeURIComponent(s.gw)}/human/fields`, {
      method: "POST", body: { controllerToken, tabId: pageId }, signal: AbortSignal.timeout(400),
    }).catch(() => undefined);
    return s.controllerToken === controllerToken && s.activeId === pageId ? result?.fields ?? [] : [];
  }

  async upload(sessionId: string, clientId: string, _id: string, ticket: string, name: string, data: string) {
    const s = await this.ensureSession(sessionId);
    if (s.owner !== clientId || !s.controllerToken) throw new Error("未接管或接管已失效");
    if (s.activeId !== _id || !s.chooser || s.chooser.ticket !== ticket) throw new Error("文件选择已失效");
    const chooser = s.chooser;
    s.chooser = undefined;
    const c = this.conn();
    if (c.endpoint.transport !== "http") throw new Error("浏览器插件需要 HTTP 网关");
    const uploaded = await fetch(`${c.endpoint.origin}/api/v1/sessions/${encodeURIComponent(s.gw)}/files?filename=${encodeURIComponent(name)}`, {
      method: "POST", headers: { authorization: `Bearer ${c.token}`, "content-type": "application/octet-stream" },
      body: Buffer.from(data, "base64"),
    });
    const file = await uploaded.json() as { fileId?: string; error?: { message?: string } };
    if (!uploaded.ok || !file.fileId) throw new Error(file.error?.message ?? "上传文件失败");
    if (s.activeId !== _id) throw new Error("文件选择已失效");
    await this.human(sessionId, clientId, "upload", { backendNodeId: chooser.backendNodeId, fileIds: [file.fileId] });
  }

  private async invoke(sessionId: string, tool: string, input: Record<string, unknown>) {
    const s = await this.ensureSession(sessionId);
    const c = this.conn();
    if (c.endpoint.transport !== "http") throw new Error("浏览器插件需要 HTTP 网关");
    const res = await fetch(`${c.endpoint.origin}/invoke`, {
      method: "POST",
      headers: { authorization: `Bearer ${c.token}`, "content-type": "application/json" },
      body: JSON.stringify({ tool, input, sessionId }),
    });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error?.message ?? "浏览器插件请求失败");
    return data;
  }

  async open(sessionId: string, url: string, pageId?: string) {
    const res = await this.invoke(sessionId, "browser.open", { url, ...(pageId ? { pageId } : {}) });
    const page = { id: res.pageId, sessionId, targetId: res.pageId, cdp: "", url: res.url, title: res.title };
    await this.sync(sessionId, await this.ensureSession(sessionId)).catch(() => undefined);
    return page;
  }
  snapshot(sessionId: string, pageId?: string) { return this.invoke(sessionId, "browser.snapshot", pageId ? { pageId } : {}); }
  async screenshot(sessionId: string, pageId?: string) { return String((await this.invoke(sessionId, "browser.screenshot", pageId ? { pageId } : {})).data ?? ""); }
  click(sessionId: string, ref: string, pageId?: string) { return this.invoke(sessionId, "browser.click", { ref, ...(pageId ? { pageId } : {}) }); }
  fill(sessionId: string, ref: string, text: string, pageId?: string) { return this.invoke(sessionId, "browser.fill", { ref, text, ...(pageId ? { pageId } : {}) }); }
  press(sessionId: string, key: string, pageId?: string) { return this.invoke(sessionId, "browser.press", { key, ...(pageId ? { pageId } : {}) }); }
  scroll(sessionId: string, direction: "up" | "down", amount = 600, pageId?: string) { return this.invoke(sessionId, "browser.scroll", { direction, amount, ...(pageId ? { pageId } : {}) }); }
  waitFor(sessionId: string, text?: string, timeoutMs = 10000, pageId?: string) {
    return this.invoke(sessionId, "browser.wait", { ...(text !== undefined ? { text } : {}), timeoutMs, ...(pageId ? { pageId } : {}) });
  }
  async list(sessionId: string) {
    const res = await this.invoke(sessionId, "browser.tabs", { action: "list" });
    await this.sync(sessionId, await this.ensureSession(sessionId)).catch(() => undefined);
    return (res as any[]).map((t) => ({ id: t.id, url: t.url, title: t.title, active: Boolean(t.active) }));
  }
  async close(sessionId: string, pageId?: string) {
    if (!pageId) throw new Error("缺少标签页");
    const s = await this.ensureSession(sessionId);
    // Only humanClose may use a controller credential. Never retry an AI denial as a human.
    await this.api(s, `/api/v1/sessions/${encodeURIComponent(s.gw)}/tabs/${encodeURIComponent(pageId)}`, { method: "DELETE" });
    await this.sync(sessionId, s);
  }
  async activateSync(sessionId: string, pageId: string, clientId?: string) {
    const s = await this.ensureSession(sessionId);
    if (clientId !== undefined) {
      if (s.owner !== clientId || !s.controllerToken) throw new Error("未接管或接管已失效");
      await this.api(s, `/api/v1/sessions/${encodeURIComponent(s.gw)}/human/tabs/${encodeURIComponent(pageId)}/activate`, { method: "POST", body: { controllerToken: s.controllerToken } });
    } else {
      await this.api(s, `/api/v1/sessions/${encodeURIComponent(s.gw)}/tabs/${encodeURIComponent(pageId)}/activate`, { method: "POST", body: {} });
    }
    await this.sync(sessionId, s);
  }
}
