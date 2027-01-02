// Platform-only lifecycle API. The phone can read status, not supply origins, grants or credentials.
import { createHmac, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PluginAccess, type PluginActivity, type StopReport, type TransferGrant } from "./access.mts";
import { type PluginBinding, type PluginContinuity, clearHandoff, readHandoff, readRemembered, writeHandoff, writeRemembered } from "./continuity.mts";
import type { PluginManifest } from "./manifest.mts";
import { verifyPluginPackage } from "./package.mts";
import { officialUpdate, requireCompatible } from "./official-update.mts";
import { PluginStore } from "./store.mts";
import { type Endpoint, PluginChannel } from "./channel.mts";
import { launchManaged } from "./managed.mts";
import { ensureBundledService, hasBundledService } from "./bundled.mts";

type Artifact = ReturnType<PluginStore["previous"]>;
type Live = { node: string; digest: string; pages: Map<string, string>; manifest: PluginManifest; controller: AbortController; channel?: PluginChannel; endpoint?: Endpoint; token?: string; binding?: PluginBinding; pendingGrants?: TransferGrant[]; established?: boolean; state: "starting" | "ready" | "offline" };
export type PluginLog = { at: string; level: "info" | "warning" | "error"; message: string };
export type { PluginActivity };
const logsLimit = 40;

export class PluginRuntime {
	readonly store: PluginStore;
	#live = new Map<string, Live>();
	readonly access = new PluginAccess(id => {
		const live = this.#live.get(id);
		if (!live?.channel) return undefined;
		return {
			socket: live.endpoint?.transport === "socket" ? live.endpoint.socketPath : undefined, page: entry => live.pages.get(entry),
			manifest: live.manifest, channel: live.channel, node: live.node, signal: live.controller.signal,
			ready: () => this.#live.get(id) === live && live.state === "ready" && !live.controller.signal.aborted &&
				live.manifest.dependencies.every(dep => this.#live.get(dep.id)?.state === "ready"),
		};
	});

	// Platform policy is supplied separately from the install pin and user's activation decision.
	readonly #managedReleases: ReadonlySet<string>;
	readonly #ensureBundled: (id: string) => Promise<{ endpoint: Endpoint; token: string }>;
	readonly #hasBundled: (id: string) => boolean;
	#starting = new Set<string>();
	#updating = new Set<string>();
	#stopping = new Map<string, Promise<StopReport>>();
	#logs = new Map<string, PluginLog[]>();
	#extraActivity = new Map<string, Map<string, PluginActivity>>();
	#externalBindings = new Map<string, { endpoint: Endpoint; token: string }>();
	#remembered: Record<string, PluginContinuity> = {};
	#rememberBroken = false;
	#coldRestored = false;

	constructor(store: PluginStore, managedReleases: readonly string[] = [], options: { ensureBundled?: (id: string) => Promise<{ endpoint: Endpoint; token: string }>; hasBundled?: (id: string) => boolean } = {}) {
		this.store = store;
		this.#managedReleases = new Set(managedReleases);
		this.#ensureBundled = options.ensureBundled ?? (id => ensureBundledService(id));
		this.#hasBundled = options.hasBundled ?? hasBundledService;
		try { this.#remembered = readRemembered(store.root); }
		catch { this.#rememberBroken = true; }
		// A leftover transfer is never a cold-start source. Only the update restore command consumes one.
		clearHandoff(this.store.root);
	}

	install(source: string, bytes: Uint8Array, pin: Parameters<PluginStore["install"]>[2]) {
		const manifest = this.store.install(source, bytes, pin);
		this.#logs.delete(manifest.id);
		this.note(manifest.id, "info", `已安装版本 ${manifest.version}`);
		return manifest;
	}

	/** Recompute on confirmation: never trust a phone-supplied version or permission diff. */
	review({ pin, bytes }: Artifact) {
		const current = this.store.open(pin.id);
		const { manifest } = verifyPluginPackage(pin.source, bytes, pin, this.store.list().filter(item => item.id !== pin.id));
		if (manifest.publisher !== current.manifest.publisher) throw new Error("Plugin publisher mismatch");
		const added = manifest.permissions.filter(permission => !current.manifest.permissions.includes(permission));
		return { id: pin.id, version: manifest.version, expected: current.sha256, digest: pin.sha256, added };
	}

	async changeRelease(artifact: Artifact, expected: string, approved: string[]) {
		const { id, added } = this.review(artifact);
		if (this.#updating.has(id) || this.stateOf(id) !== "disabled") throw new Error("Plugin：请先安全停用再切换版本");
		if (approved.length !== added.length || added.some(key => !approved.includes(key))) throw new Error("Plugin：新增权限未批准");
		this.#updating.add(id);
		try {
			await this.store.replace(artifact.bytes, artifact.pin, expected, async candidate => {
				if (candidate.manifest.service.mode === "external") return;
				const controller = new AbortController();
				try {
					const { endpoint, token } = await launchManaged(candidate, this.#managedReleases, controller.signal, () => controller.abort());
					const channel = new PluginChannel(candidate.manifest.service, endpoint, token);
					try { await channel.health(); controller.signal.throwIfAborted(); }
					finally { channel.close(); }
				} finally { controller.abort(); }
			});
			this.#externalBindings.delete(id);
			this.forget(id);
			this.note(id, "info", `已切换至 ${artifact.pin.version}，未自动启动`);
		} finally { this.#updating.delete(id); }
	}

	/** Append one bounded, metadata-only log entry. Never pass credentials or file contents here. */
	note(id: string, level: PluginLog["level"], message: string) {
		const list = this.#logs.get(id) ?? [];
		list.push({ at: new Date().toISOString(), level, message: message.slice(0, 200) });
		if (list.length > logsLimit) list.splice(0, list.length - logsLimit);
		this.#logs.set(id, list);
	}

	private stateOf(id: string) {
		return this.#stopping.has(id) ? "stopping" : this.#live.get(id)?.state ?? "disabled";
	}

	/** Management view: declarations, live status, data usage, bounded logs, missing environment and repairs. */
	details() {
		return this.store.list().map(manifest => {
			const { id } = manifest;
			const release = this.store.open(id);
			const state = this.stateOf(id);
			const approved = this.#managedReleases.has(release.sha256);
			const missingEnvironment = [];
			if (manifest.service.mode === "managed" && !approved) {
				missingEnvironment.push({ code: "managed-review", message: "这个托管版本没有平台审核记录，只能连接已有外部服务或卸载" });
			}
			if (manifest.service.mode === "external" && state === "disabled") {
				missingEnvironment.push({ code: "not-connected", message: this.#hasBundled(id) ? "还没有启动本机服务" : "还没有连接到已有服务" });
			}
			if (state === "offline") missingEnvironment.push({ code: "offline", message: "服务连接中断，检查服务后重新检查连接" });
			const usage = this.store.usage(id);
			const activity = [
				...this.access.activity(id),
				...(this.#live.get(id)?.channel?.activity() ?? []),
				...(this.#extraActivity.get(id)?.values() ?? []),
			];
			const actions = [];
			const remembered = this.isRemembered(id);
			if ((state === "disabled" || state === "offline") && this.#hasBundled(id)) actions.push({ kind: "start", label: "启动本机服务" });
			if (state === "disabled" && manifest.service.mode === "external") {
				if (this.#externalBindings.has(id)) actions.push({ kind: "reconnect", label: "重新连接" });
				actions.push({ kind: "connect", label: "连接已有服务" });
			}
			if (state === "disabled" && manifest.service.mode === "managed" && approved) actions.push({ kind: "start", label: "启动托管服务" });
			if ((state === "ready" || state === "offline") && !remembered) actions.push({ kind: "remember", label: "记住连接和授权" });
			if (remembered) actions.push({ kind: "forget", label: "停止自动恢复" });
			if (state === "ready" || state === "offline") actions.push({ kind: "probe", label: "重新检查连接" });
			if (["ready", "offline", "starting", "stopping"].includes(state)) actions.push({ kind: "disable", label: "停用" });
			if (state === "disabled" && (usage.bytes > 0 || usage.files > 0)) actions.push({ kind: "clear-data", label: "清除数据" });
			actions.push({ kind: "uninstall", label: "卸载并保留数据" });
			return {
				id, publisher: manifest.publisher, name: manifest.name, version: manifest.version,
				digest: release.sha256, previous: release.previous, permissions: [...manifest.permissions],
				service: { kind: manifest.service.kind, mode: manifest.service.mode, transport: manifest.service.transport,
					runtime: manifest.service.runtime, realtime: manifest.service.realtime, health: manifest.service.health,
					...(manifest.service.entry ? { entry: manifest.service.entry } : {}) },
				tools: manifest.tools.map(tool => ({ ...tool, granted: this.access.grantedTools(id).includes(tool.id) })),
				entries: manifest.entries.map(entry => ({ ...entry, granted: this.#live.get(id)?.pages.has(entry.id) ?? false })),
				state, remembered, missingEnvironment, data: usage, activity, logs: [...(this.#logs.get(id) ?? [])], actions,
			};
		});
	}

	/** Connect an installed package to a user-operated service. The release digest is local, not user-entered. */
	async connectExternal(id: string, endpoint: Endpoint, token: string, options: { remember?: boolean } = {}) {
		const release = this.store.open(id);
		try {
			await this.enable(id, { mode: "external", approvedSha256: release.sha256, endpoint, token });
			this.#externalBindings.set(id, { endpoint, token });
			if (options.remember) this.remember(id);
			else this.forget(id);
			this.note(id, "info", "已连接到已有服务");
		} catch (error) {
			this.note(id, "error", "连接已有服务失败");
			throw error;
		}
	}

	/** Reconnect the last explicitly approved external endpoint without asking for the secret again. */
	async reconnect(id: string) {
		const binding = this.#externalBindings.get(id);
		if (!binding) throw new Error("No remembered external connection");
		await this.connectExternal(id, binding.endpoint, binding.token);
	}

	async startManaged(id: string) {
		const release = this.store.open(id);
		if (release.manifest.service.mode !== "managed" || !this.#managedReleases.has(release.sha256)) {
			throw new Error("Managed plugin release not approved");
		}
		try {
			await this.enable(id, { mode: "managed", approvedSha256: release.sha256 });
			this.#grantEntries(id);
			this.remember(id);
			this.note(id, "info", "托管服务已启动");
		} catch (error) {
			this.note(id, "error", "托管服务启动失败");
			throw error;
		}
	}

	/** One tap on the phone: start the local service (or the approved managed child), connect internally, light the declared entries. AI tool grants stay off. */
	async start(id: string) {
		if (this.#starting.has(id)) throw new Error("Plugin：正在启动，请稍候");
		this.#starting.add(id);
		try { await this.#start(id); }
		finally { this.#starting.delete(id); }
	}

	async #start(id: string) {
		const release = this.store.open(id);
		if (this.#live.has(id)) {
			if (await this.probe(id)) { this.#grantEntries(id); this.remember(id); return; }
			try { await this.disable(id, 0); }
			catch { throw new Error("Plugin：请先停用插件或处理活动操作，再重新启动"); }
		}
		if (release.manifest.service.mode === "managed") { await this.startManaged(id); return; }
		if (!this.#hasBundled(id)) throw new Error("Plugin：没有本机捆绑服务，请手动连接");
		const { endpoint, token } = await this.#ensureBundled(id);
		await this.connectExternal(id, endpoint, token, { remember: true });
		this.#grantEntries(id);
		this.remember(id);
		this.note(id, "info", "本机服务已启动");
	}

	/** The start tap is the entry decision; tool permissions are granted separately, never by starting. */
	#grantEntries(id: string) {
		const release = this.store.open(id);
		for (const entry of release.manifest.entries) this.grantPage(id, entry.id, entry.permissions);
	}

	status() {
		return this.store.list().map(({ id, name, version, service }) => ({
			id, name, version, mode: service.mode,
			state: this.#stopping.has(id) ? "stopping" : this.#live.get(id)?.state ?? "disabled",
		}));
	}

	async enable(id: string, binding: PluginBinding, node = "host") {
		if (this.#updating.has(id) || this.#live.has(id) || this.#stopping.has(id)) throw new Error("Disconnect plugin first");
		const release = this.store.open(id);
		const { service, dependencies } = release.manifest;
		if (release.sha256 !== binding.approvedSha256 || service.mode !== binding.mode) throw new Error("Plugin binding not approved");
		if (binding.mode === "managed" && !this.#managedReleases.has(release.sha256)) {
			throw new Error("Third-party plugins require an external service");
		}
		if (dependencies.some(dep => this.#live.get(dep.id)?.state !== "ready")) throw new Error("Plugin dependency offline");
		const live: Live = { node, digest: release.sha256, pages: new Map(), manifest: release.manifest, controller: new AbortController(), binding, state: "starting" };
		this.#live.set(id, live);
		const stopped = () => {
			live.state = "offline";
			live.channel?.close();
			live.controller.abort();
		};
		let checkAt = 0;
		const timer = setInterval(async () => {
			if (!await this.probe(id) || Date.now() < checkAt) return;
			checkAt = Date.now() + 3600000;
			await this.refreshOfficial(id);
		}, 15000);
		timer.unref();
		live.controller.signal.addEventListener("abort", () => clearInterval(timer), { once: true });
		try {
			const { endpoint, token } = binding.mode === "external" ? binding : await launchManaged(release, this.#managedReleases, live.controller.signal, stopped);
			if (live.controller.signal.aborted || live.state === "offline") throw new Error("Plugin stopped");
			live.endpoint = endpoint;
			live.token = token;
			live.channel = new PluginChannel(service, endpoint, token, id === "containers" ? 16000 : undefined);
			await live.channel.health();
			if (live.controller.signal.aborted) throw new Error("Plugin stopped");
			live.state = "ready";
			live.established = true;
			this.#applyPending(id, live);
			this.note(id, "info", "已连接");
		} catch {
			if (binding.mode === "managed") stopped();
			else live.state = "offline";
			this.note(id, "error", "启动失败");
			throw new Error("Plugin failed to start");
		}
	}

	/** The signed mirror follows host releases. Never replace a running external service or issue a new grant. */
	async refreshOfficial(id: string) {
		if (!["search", "searxng", "browser"].includes(id) || this.#updating.has(id) || this.stateOf(id) !== "ready") return;
		const live = this.#live.get(id);
		if (!live?.channel || live.binding?.mode !== "external" || this.access.activity(id).length || this.#extraActivity.get(id)?.size) return;
		this.#updating.add(id);
		try {
			const artifact = officialUpdate(this.store, id);
			if (!artifact) return;
			const remembered = this.isRemembered(id);
			const channel = live.channel;
			await this.store.replace(artifact.bytes, artifact.pin, live.digest, async candidate => {
				requireCompatible(live.manifest, candidate.manifest);
				const health = JSON.parse(await channel.health());
				if (health?.ok !== true || health.pluginVersion !== candidate.manifest.version ||
					this.#live.get(id) !== live || this.stateOf(id) !== "ready" || this.access.activity(id).length) {
					throw new Error("Gateway not ready for adapter");
				}
			});
			live.manifest = this.store.open(id).manifest;
			live.digest = artifact.pin.sha256;
			live.binding = { ...live.binding, approvedSha256: live.digest };
			if (remembered) this.remember(id);
			this.note(id, "info", `已自动更新至 ${live.manifest.version}，未新增授权`);
		} catch { this.note(id, "warning", "自动更新未通过，请检查签名、权限和外部服务版本"); }
		finally { this.#updating.delete(id); }
	}

	#applyPending(id: string, live: Live) {
		const grants = live.pendingGrants;
		if (!grants || live.state !== "ready") return;
		live.pendingGrants = undefined;
		try { this.access.restorePluginGrants(id, grants); }
		catch { this.note(id, "error", "授权未能恢复，请重新批准"); }
	}

	async probe(id: string) {
		const live = this.#live.get(id);
		if (!live?.channel || this.#stopping.has(id) || live.controller.signal.aborted || live.state === "starting") return false;
		const before = live.state;
		try {
			await live.channel.health();
			if (this.#live.get(id) !== live) return false;
			live.state = "ready";
			live.established = true;
			this.#applyPending(id, live);
			if (before === "offline") this.note(id, "info", "服务连接恢复");
			return true;
		} catch {
			live.state = "offline";
			if (before !== "offline") this.note(id, "error", "服务连接中断");
			return false;
		}
	}

	/** Human access is independent of activation and AI grants, and expires with this connection. */
	grantPage(id: string, entry: string, approved: readonly string[]) {
		const live = this.#live.get(id);
		const page = live?.manifest.entries.find(item => item.id === entry);
		if (this.#stopping.has(id) || live?.state !== "ready" || !page || page.permissions.some(permission => !approved.includes(permission))) {
			throw new Error("Page grant denied");
		}
		live.pages.set(entry, randomUUID());
		this.#touchRemembered(id);
	}

	revokePage(id: string, entry: string) {
		this.#live.get(id)?.pages.delete(entry);
		this.#touchRemembered(id);
	}

	/** Every approved UI entry, in a single slot-tagged registration shared by all hosts. */
	entries() {
		const entries = [];
		for (const [plugin, live] of this.#live) {
			if (this.#stopping.has(plugin) || !["ready", "offline"].includes(live.state) || live.manifest.dependencies.some(dep => !["ready", "offline"].includes(this.#live.get(dep.id)?.state ?? ""))) continue;
			for (const entry of live.manifest.entries) {
				if (live.pages.has(entry.id)) entries.push({ plugin, entry: entry.id, title: entry.title, slot: entry.slot, ...(entry.bridge ? { bridge: entry.bridge } : {}) });
			}
		}
		return entries;
	}

	pages() {
		return this.entries().filter(item => item.slot === "apps").map(({ plugin, entry, title }) => ({ plugin, entry, title }));
	}

	openPage(id: string, entry: string) {
		const live = this.#live.get(id);
		if (!live || !this.entries().some(item => item.plugin === id && item.entry === entry)) return undefined;
		const release = this.store.open(id);
		if (release.sha256 !== live.digest) return undefined;
		const page = release.manifest.entries.find(item => item.id === entry);
		if (!page) return;
		const management = id === "containers" && entry === "manage" && page.permissions.includes("node:manage") && live.endpoint?.transport === "socket";
		return { html: release.files.get(page.page), title: page.title, ...(management ? { management: live.pages.get(entry) } : {}) };
	}

	/** The page lease cannot outlive its authorization or be used against another installation. */
	async manageContainers(lease: string, payload: string) {
		const live = this.#live.get("containers");
		if (!live?.channel || !lease || this.openPage("containers", "manage")?.management !== lease) throw new Error("Page grant denied");
		const raw = await live.channel.invoke(payload, live.controller.signal);
		if (this.stateOf("containers") !== "ready" || live.pages.get("manage") !== lease || live.controller.signal.aborted) throw new Error("Page grant expired");
		return JSON.parse(raw) as unknown;
	}

	/** Graceful stop: refuse new work, let in-flight calls settle within the grace, then disconnect. */
	disable(id: string, graceMs = 1500): Promise<StopReport> {
		const existing = this.#stopping.get(id);
		if (existing) return existing;
		const stopping = (async () => {
			const live = this.#live.get(id);
			if (!live) {
				this.access.revokePlugin(id);
				this.forget(id);
				return { interrupted: 0, uncertain: 0 };
			}
			if (id === "terminal" && live.established && live.channel && !live.controller.signal.aborted) {
				const busy = await live.channel.invoke('{"op":"busy"}').catch(() => undefined);
				if (busy !== "false" || this.#extraActivity.get(id)?.size) {
					throw new Error(busy === undefined ? "Plugin：无法确认终端状态，请先恢复连接" : "Plugin：请先关闭活动终端并确认命令结果");
				}
			}
			const report = await this.access.retire(id, graceMs);
			this.#live.delete(id);
			this.forget(id);
			live.channel?.close();
			live.controller.abort();
			this.#extraActivity.delete(id);
			this.note(id, report.uncertain ? "warning" : "info", report.uncertain
				? `已停用；${report.uncertain} 个调用结果未知，不会自动重放` : "已停用");
			return report;
		})();
		this.#stopping.set(id, stopping);
		return stopping.finally(() => { this.#stopping.delete(id); });
	}

	/** Bind each reply and console lease to this particular human approval. */
	async cockpit(op: string, input: Record<string, unknown>) {
		const entry = op === "quota" ? "quota" : "manage";
		const permission = entry === "manage" ? "cockpit:manage" : "quota:read";
		const live = this.#live.get("cockpit");
		const generation = live?.pages.get(entry);
		if (!generation || !live?.channel || !live.token || this.stateOf("cockpit") !== "ready" ||
			!live.manifest.entries.some(e => e.id === entry && e.permissions.includes(permission))) throw new Error("Page grant denied");
		const payload = JSON.stringify({ generation, op, input });
		const raw = op === "quota" ? await live.channel.invoke(payload) : await live.channel.invokeCockpit(payload);
		if (this.stateOf("cockpit") !== "ready" || this.#live.get("cockpit")?.pages.get(entry) !== generation || raw.includes(live.token)) {
			throw new Error("Page grant expired");
		}
		const { code, body } = JSON.parse(raw);
		if (![200, 400, 403, 409, 503].includes(code) || !body || typeof body !== "object") throw new Error("Invalid plugin response");
		return { code, body };
	}

	/** Platform-only invocation for host-owned plugin settings, never exposed to clients. */
	async invoke(id: string, payload: string, signal?: AbortSignal) {
		const live = this.#live.get(id);
		if (!live?.channel || this.stateOf(id) !== "ready") throw new Error("Plugin unavailable");
		return live.channel.invoke(payload, signal);
	}

	/** Internal host adapter access to an active plugin's service endpoint; never expose to clients/logs. */
	connection(id: string): { endpoint: Endpoint; token: string } | undefined {
		const live = this.#live.get(id);
		if (!live || this.stateOf(id) !== "ready" || !live.endpoint || !live.token || live.controller.signal.aborted) return undefined;
		return { endpoint: live.endpoint, token: live.token };
	}

	/** Private supervisor IPC only. Never expose transport credentials to a tool, page or log. */
	pluginHandoff() {
		const plugins: Record<string, PluginContinuity> = {};
		for (const [id, live] of this.#live) {
			if (this.#stopping.has(id) || !live.endpoint || !live.token || !live.binding) continue;
			const release = this.store.open(id);
			if (release.sha256 !== live.digest) continue;
			const { ino, birthtimeMs } = fs.statSync(release.versionDir);
			plugins[id] = { schema: 1, digest: live.digest, install: { ino, birthtimeMs }, binding: live.binding,
				pages: [...live.pages.keys()], grants: this.access.pluginGrants(id) };
		}
		const state = { schema: 1 as const, plugins };
		writeHandoff(this.store.root, plugins);
		return state;
	}

	/** Update-only: accept the supervisor payload, or the private one-shot file dropped by an older supervisor. */
	async restorePluginHandoff(state?: ReturnType<PluginRuntime["pluginHandoff"]>) {
		const plugins = state ? state.plugins : readHandoff(this.store.root);
		if (!plugins) { await this.restoreRemembered(); return; }
		for (const [id, entry] of Object.entries(plugins)) await this.#restoreContinuity(id, entry, false);
		clearHandoff(this.store.root);
	}

	clearPluginHandoff() { clearHandoff(this.store.root); }

	async #restoreContinuity(id: string, saved: PluginContinuity, cold: boolean) {
		const release = this.store.open(id);
		const { ino, birthtimeMs } = fs.statSync(release.versionDir);
		if (release.sha256 !== saved.digest || ino !== saved.install.ino || birthtimeMs !== saved.install.birthtimeMs) {
			throw new Error("插件安装已变化");
		}
		let live = this.#live.get(id);
		if (!live && saved.binding.mode === "external" && this.#hasBundled(id)) {
			// A remembered bundled plugin brings its local gateway back before connecting; offline fallback below keeps the old binding.
			try { await this.#ensureBundled(id); } catch { /* keep the saved binding */ }
		}
		if (!live) {
			try { await this.enable(id, saved.binding); }
			catch { /* An external service may still be offline; keep its approved binding. */ }
			live = this.#live.get(id);
			if (!live) throw new Error("Plugin failed to restore");
		}
		live.established = true;
		if (saved.binding.mode === "external") this.#externalBindings.set(id, { endpoint: saved.binding.endpoint, token: saved.binding.token });
		for (const entryId of saved.pages) {
			if (!live.manifest.entries.some(entry => entry.id === entryId) || live.pages.has(entryId)) continue;
			live.pages.set(entryId, randomUUID());
		}
		if (saved.grants.length) {
			if (live.state === "ready") this.access.restorePluginGrants(id, saved.grants);
			else live.pendingGrants = saved.grants;
		}
		if (cold) this.note(id, "info", live.state === "ready" ? "已从记住的连接恢复" : "已恢复连接，服务暂时离线");
	}

	hasRemembered() { return !this.#coldRestored && (this.#rememberBroken || Object.keys(this.#remembered).length > 0); }

	/** Cold boot restores only explicit remembered state; candidates do not call this before activation. */
	async restoreRemembered() {
		if (this.#coldRestored) return;
		this.#coldRestored = true;
		if (this.#rememberBroken) { console.error("插件自动恢复记录无效，未自动连接"); return; }
		for (const [id, saved] of Object.entries(this.#remembered)) {
			try { await this.#restoreContinuity(id, saved, true); }
			catch {
				this.note(id, "error", "记住的连接无法恢复，请重新连接");
				if (!this.store.list().some(item => item.id === id)) this.forget(id);
			}
		}
	}

	/** Compatibility with a supervisor/worker built before generic plugin continuity. */
	async restoreTerminalHandoff(state: { digest: string; ino: number; birthtimeMs: number; endpoint: Endpoint; token: string; panel: boolean; grants: { target: Parameters<PluginAccess["restorePluginGrants"]>[1][number]["target"]; generation: string; tool: string; sessions: string[] }[] }) {
		if (!state) return;
		await this.#restoreContinuity("terminal", { schema: 1, digest: state.digest, install: { ino: state.ino, birthtimeMs: state.birthtimeMs },
			binding: { mode: "external", approvedSha256: state.digest, endpoint: state.endpoint, token: state.token },
			pages: state.panel ? ["panel"] : [], grants: state.grants.map(grant => ({ ...grant, plugin: "terminal", permissions: ["process:pty"] })) }, false);
	}

	/** A distinct Socket directory and credential for each operator-provisioned container. */
	containerTerminal(name: string) {
		const node = this.access.terminalNode();
		const live = this.#live.get("terminal");
		if (!node?.panel || !live?.token || this.#stopping.has("terminal") || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}$/.test(name)) {
			throw new Error("容器终端未授权");
		}
		const target = `container:${name}`;
		const socket = path.join(path.dirname(node.socket), `container-${name}`, "node.sock");
		const token = createHmac("sha256", live.token).update(target).digest("hex");
		const channel = new PluginChannel(live.manifest.service, { transport: "socket", socketPath: socket }, token);
		return { target, socket, channel, signal: node.signal, panel: node.panel };
	}

	/** One explicit user decision allows a declared tool for AI in future sessions, independent of activation. */
	grantTool(id: string, tool: string, approved: readonly string[]) {
		const live = this.#live.get(id);
		const action = live?.manifest.tools.find(item => item.id === tool);
		if (live?.state !== "ready" || this.#stopping.has(id) || !action || action.permissions.some(p => !approved.includes(p))) {
			throw new Error("Invalid plugin tool grant");
		}
		this.access.grant({ kind: "new-sessions", principal: "*", workspace: "*", node: live.node, actor: "ai" }, id, tool, approved);
		this.#touchRemembered(id);
	}

	revokeTool(id: string, tool: string) {
		this.access.revokeTool(id, tool);
		this.#touchRemembered(id);
	}

	/** A plugin integration can mark its own active work (for example takeover or transfer). */
	reportActivity(id: string, key: string, kind: PluginActivity["kind"], label: string) {
		const map = this.#extraActivity.get(id) ?? new Map<string, PluginActivity>();
		map.set(key, { kind, label: label.slice(0, 120) });
		this.#extraActivity.set(id, map);
	}

	clearActivity(id: string, key: string) {
		this.#extraActivity.get(id)?.delete(key);
	}

	isRemembered(id: string) {
		const release = this.store.list().some(item => item.id === id) ? this.store.open(id) : undefined;
		return !!release && this.#remembered[id]?.digest === release.sha256;
	}

	/** Explicit opt-in: persist the current connection and approved state in a private host file. */
	remember(id: string) {
		const live = this.#live.get(id);
		if (!live?.endpoint || !live.token || !live.binding) throw new Error("Connect plugin before remembering it");
		const release = this.store.open(id);
		if (release.sha256 !== live.digest) throw new Error("Plugin release changed");
		const { ino, birthtimeMs } = fs.statSync(release.versionDir);
		this.#remembered[id] = { schema: 1, digest: live.digest, install: { ino, birthtimeMs }, binding: live.binding,
			pages: [...live.pages.keys()], grants: this.access.pluginGrants(id).filter(grant => grant.target.kind === "new-sessions") };
		writeRemembered(this.store.root, this.#remembered);
	}

	forget(id: string) {
		if (!(id in this.#remembered)) return;
		delete this.#remembered[id];
		writeRemembered(this.store.root, this.#remembered);
	}

	#touchRemembered(id: string) {
		if (!this.isRemembered(id)) return;
		try { this.remember(id); }
		catch { this.note(id, "error", "未能保存自动恢复状态"); }
	}

	/** Data deletion is explicit and only allowed while the plugin is stopped. */
	clearData(id: string) {
		if (this.#updating.has(id) || this.#live.has(id) || this.#stopping.has(id)) throw new Error("Plugin must be disabled before clearing data");
		if (!this.store.list().some(item => item.id === id)) throw new Error("No plugin with this id");
		this.store.clearData(id);
		this.note(id, "info", "已清除插件数据");
	}

	/** Remove installed code and revoke access; retain private data, never stop an external service. */
	async uninstall(id: string, graceMs = 1500) {
		if (this.#updating.has(id)) throw new Error("Plugin update in progress");
		const report = await this.disable(id, graceMs);
		if (this.#updating.has(id)) throw new Error("Plugin update in progress");
		this.#externalBindings.delete(id);
		this.forget(id);
		this.access.revokePlugin(id);
		const data = this.store.uninstall(id);
		this.#logs.delete(id);
		return { ...report, data };
	}
}

export const plugins = new PluginRuntime(new PluginStore(path.join(os.homedir(), ".pi-mobile", "plugins")),
	process.env.ALDERA_MANAGED_DIGESTS?.split(",").filter(key => /^[a-f0-9]{64}$/.test(key)));
