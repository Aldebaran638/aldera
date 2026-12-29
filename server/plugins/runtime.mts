// Platform-only lifecycle API. The phone can read status, not supply origins, grants or credentials.
import os from "node:os";
import path from "node:path";
import { PluginAccess, type PluginActivity, type StopReport } from "./access.mts";
import type { PluginManifest } from "./manifest.mts";
import { PluginStore } from "./store.mts";
import { type Endpoint, PluginChannel } from "./channel.mts";
import { launchManaged } from "./managed.mts";

type Binding = { mode: "managed"; approvedSha256: string } |
	{ mode: "external"; approvedSha256: string; endpoint: Endpoint; token: string };
type Live = { node: string; digest: string; pages: Set<string>; manifest: PluginManifest; controller: AbortController; channel?: PluginChannel; endpoint?: Endpoint; token?: string; state: "starting" | "ready" | "offline" };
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
			manifest: live.manifest, channel: live.channel, node: live.node, signal: live.controller.signal,
			ready: () => this.#live.get(id) === live && live.state === "ready" && !live.controller.signal.aborted &&
				live.manifest.dependencies.every(dep => this.#live.get(dep.id)?.state === "ready"),
		};
	});

	// Platform policy is supplied separately from the install pin and user's activation decision.
	readonly #managedReleases: ReadonlySet<string>;
	#stopping = new Map<string, Promise<StopReport>>();
	#logs = new Map<string, PluginLog[]>();
	#extraActivity = new Map<string, Map<string, PluginActivity>>();
	#externalBindings = new Map<string, { endpoint: Endpoint; token: string }>();

	constructor(store: PluginStore, managedReleases: readonly string[] = []) {
		this.store = store;
		this.#managedReleases = new Set(managedReleases);
	}

	install(source: string, bytes: Uint8Array, pin: Parameters<PluginStore["install"]>[2]) {
		const manifest = this.store.install(source, bytes, pin);
		this.#logs.delete(manifest.id);
		this.note(manifest.id, "info", `已安装版本 ${manifest.version}`);
		return manifest;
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
				missingEnvironment.push({ code: "not-connected", message: "还没有连接到已有服务" });
			}
			if (state === "offline") missingEnvironment.push({ code: "offline", message: "服务连接中断，检查服务后重新检查连接" });
			const usage = this.store.usage(id);
			const activity = [
				...this.access.activity(id),
				...(this.#live.get(id)?.channel?.activity() ?? []),
				...(this.#extraActivity.get(id)?.values() ?? []),
			];
			const actions = [];
			if (state === "disabled" && manifest.service.mode === "external") {
				if (this.#externalBindings.has(id)) actions.push({ kind: "reconnect", label: "重新连接" });
				actions.push({ kind: "connect", label: "连接已有服务" });
			}
			if (state === "disabled" && manifest.service.mode === "managed" && approved) actions.push({ kind: "start", label: "启动托管服务" });
			if (state === "ready" || state === "offline") actions.push({ kind: "probe", label: "重新检查连接" });
			if (["ready", "offline", "starting", "stopping"].includes(state)) actions.push({ kind: "disable", label: "停用" });
			if (state === "disabled" && (usage.bytes > 0 || usage.files > 0)) actions.push({ kind: "clear-data", label: "清除数据" });
			actions.push({ kind: "uninstall", label: "卸载并保留数据" });
			return {
				id, publisher: manifest.publisher, name: manifest.name, version: manifest.version,
				digest: release.sha256, permissions: [...manifest.permissions],
				service: { kind: manifest.service.kind, mode: manifest.service.mode, transport: manifest.service.transport,
					runtime: manifest.service.runtime, realtime: manifest.service.realtime, health: manifest.service.health,
					...(manifest.service.entry ? { entry: manifest.service.entry } : {}) },
				tools: manifest.tools.map(tool => ({ ...tool, granted: this.access.grantedTools(id).includes(tool.id) })),
				entries: manifest.entries.map(entry => ({ ...entry, granted: this.#live.get(id)?.pages.has(entry.id) ?? false })),
				state, missingEnvironment, data: usage, activity, logs: [...(this.#logs.get(id) ?? [])], actions,
			};
		});
	}

	/** Connect an installed package to a user-operated service. The release digest is local, not user-entered. */
	async connectExternal(id: string, endpoint: Endpoint, token: string) {
		const release = this.store.open(id);
		try {
			await this.enable(id, { mode: "external", approvedSha256: release.sha256, endpoint, token });
			this.#externalBindings.set(id, { endpoint, token });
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
			this.note(id, "info", "托管服务已启动");
		} catch (error) {
			this.note(id, "error", "托管服务启动失败");
			throw error;
		}
	}

	status() {
		return this.store.list().map(({ id, name, version, service }) => ({
			id, name, version, mode: service.mode,
			state: this.#stopping.has(id) ? "stopping" : this.#live.get(id)?.state ?? "disabled",
		}));
	}

	async enable(id: string, binding: Binding, node = "host") {
		if (this.#live.has(id) || this.#stopping.has(id)) throw new Error("Disconnect plugin first");
		const release = this.store.open(id);
		const { service, dependencies } = release.manifest;
		if (release.sha256 !== binding.approvedSha256 || service.mode !== binding.mode) throw new Error("Plugin binding not approved");
		if (binding.mode === "managed" && !this.#managedReleases.has(release.sha256)) {
			throw new Error("Third-party plugins require an external service");
		}
		if (dependencies.some(dep => this.#live.get(dep.id)?.state !== "ready")) throw new Error("Plugin dependency offline");
		const live: Live = { node, digest: release.sha256, pages: new Set(), manifest: release.manifest, controller: new AbortController(), state: "starting" };
		this.#live.set(id, live);
		const offline = () => {
			live.state = "offline";
			live.channel?.close();
			live.controller.abort();
		};
		try {
			const { endpoint, token } = binding.mode === "external" ? binding : await launchManaged(release, this.#managedReleases, live.controller.signal, offline);
			if (live.controller.signal.aborted || live.state === "offline") throw new Error("Plugin stopped");
			live.endpoint = endpoint;
			live.token = token;
			live.channel = new PluginChannel(service, endpoint, token);
			await live.channel.health();
			if (live.controller.signal.aborted) throw new Error("Plugin stopped");
			live.state = "ready";
			this.note(id, "info", "已连接");
			const timer = setInterval(() => { void this.probe(id); }, 15000);
			timer.unref();
			live.controller.signal.addEventListener("abort", () => clearInterval(timer), { once: true });
		} catch {
			offline();
			this.note(id, "error", "启动失败");
			throw new Error("Plugin failed to start");
		}
	}

	async probe(id: string) {
		const live = this.#live.get(id);
		if (!live?.channel || this.#stopping.has(id) || live.controller.signal.aborted || live.state === "starting") return false;
		const before = live.state;
		try {
			await live.channel.health();
			if (this.#live.get(id) !== live) return false;
			live.state = "ready";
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
		live.pages.add(entry);
	}

	revokePage(id: string, entry: string) {
		this.#live.get(id)?.pages.delete(entry);
	}

	/** Every approved UI entry, in a single slot-tagged registration shared by all hosts. */
	entries() {
		const entries = [];
		for (const [plugin, live] of this.#live) {
			if (this.#stopping.has(plugin) || live.state !== "ready" || live.manifest.dependencies.some(dep => this.#live.get(dep.id)?.state !== "ready")) continue;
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
		if (page) return { html: release.files.get(page.page), title: page.title };
	}

	/** Graceful stop: refuse new work, let in-flight calls settle within the grace, then disconnect. */
	disable(id: string, graceMs = 1500): Promise<StopReport> {
		const existing = this.#stopping.get(id);
		if (existing) return existing;
		const stopping = (async () => {
			const live = this.#live.get(id);
			if (!live) {
				this.access.revokePlugin(id);
				return { interrupted: 0, uncertain: 0 };
			}
			const report = await this.access.retire(id, graceMs);
			this.#live.delete(id);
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

	/** Internal host adapter access to an active plugin's service endpoint; never expose to clients/logs. */
	connection(id: string): { endpoint: Endpoint; token: string } | undefined {
		const live = this.#live.get(id);
		if (!live || live.state !== "ready" || !live.endpoint || !live.token || live.controller.signal.aborted) return undefined;
		return { endpoint: live.endpoint, token: live.token };
	}

	/** One explicit user decision allows a declared tool for AI in future sessions, independent of activation. */
	grantTool(id: string, tool: string, approved: readonly string[]) {
		const live = this.#live.get(id);
		const action = live?.manifest.tools.find(item => item.id === tool);
		if (live?.state !== "ready" || this.#stopping.has(id) || !action || action.permissions.some(p => !approved.includes(p))) {
			throw new Error("Invalid plugin tool grant");
		}
		this.access.grant({ kind: "new-sessions", principal: "*", workspace: "*", node: live.node, actor: "ai" }, id, tool, approved);
	}

	revokeTool(id: string, tool: string) {
		this.access.revokeTool(id, tool);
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

	/** Data deletion is explicit and only allowed while the plugin is stopped. */
	clearData(id: string) {
		if (this.#live.has(id) || this.#stopping.has(id)) throw new Error("Plugin must be disabled before clearing data");
		if (!this.store.list().some(item => item.id === id)) throw new Error("No plugin with this id");
		this.store.clearData(id);
		this.note(id, "info", "已清除插件数据");
	}

	/** Remove installed code and revoke access; retain private data, never stop an external service. */
	async uninstall(id: string, graceMs = 1500) {
		const report = await this.disable(id, graceMs);
		this.access.revokePlugin(id);
		const data = this.store.uninstall(id);
		this.#logs.delete(id);
		return { ...report, data };
	}
}

export const plugins = new PluginRuntime(new PluginStore(path.join(os.homedir(), ".pi-mobile", "plugins")));
