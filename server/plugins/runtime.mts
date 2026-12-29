// Platform-only lifecycle API. The phone can read status, not supply origins, grants or credentials.
import os from "node:os";
import path from "node:path";
import { PluginAccess, type StopReport } from "./access.mts";
import type { PluginManifest } from "./manifest.mts";
import { PluginStore } from "./store.mts";
import { type Endpoint, PluginChannel } from "./channel.mts";
import { launchManaged } from "./managed.mts";

type Binding = { mode: "managed"; approvedSha256: string } |
	{ mode: "external"; approvedSha256: string; endpoint: Endpoint; token: string };
type Live = { node: string; digest: string; pages: Set<string>; manifest: PluginManifest; controller: AbortController; channel?: PluginChannel; state: "starting" | "ready" | "offline" };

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

	constructor(store: PluginStore, managedReleases: readonly string[] = []) {
		this.store = store;
		this.#managedReleases = new Set(managedReleases);
	}

	install(source: string, bytes: Uint8Array, pin: Parameters<PluginStore["install"]>[2]) {
		return this.store.install(source, bytes, pin);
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
			live.channel = new PluginChannel(service, endpoint, token);
			await live.channel.health();
			if (live.controller.signal.aborted) throw new Error("Plugin stopped");
			live.state = "ready";
			const timer = setInterval(() => { void this.probe(id); }, 15000);
			timer.unref();
			live.controller.signal.addEventListener("abort", () => clearInterval(timer), { once: true });
		} catch {
			offline();
			throw new Error("Plugin failed to start");
		}
	}

	async probe(id: string) {
		const live = this.#live.get(id);
		if (!live?.channel || this.#stopping.has(id) || live.controller.signal.aborted || live.state === "starting") return false;
		try {
			await live.channel.health();
			if (this.#live.get(id) !== live) return false;
			live.state = "ready";
			return true;
		} catch {
			live.state = "offline";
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

	pages() {
		const pages = [];
		for (const [plugin, live] of this.#live) {
			if (this.#stopping.has(plugin) || live.state !== "ready" || live.manifest.dependencies.some(dep => this.#live.get(dep.id)?.state !== "ready")) continue;
			for (const { id, title, slot } of live.manifest.entries) {
				if (slot === "apps" && live.pages.has(id)) pages.push({ plugin, entry: id, title });
			}
		}
		return pages;
	}

	openPage(id: string, entry: string) {
		const live = this.#live.get(id);
		if (!live || !this.pages().some(item => item.plugin === id && item.entry === entry)) return undefined;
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
			return report;
		})();
		this.#stopping.set(id, stopping);
		return stopping.finally(() => { this.#stopping.delete(id); });
	}

	/** Remove installed code and revoke access; retain private data, never stop an external service. */
	async uninstall(id: string, graceMs = 1500) {
		const report = await this.disable(id, graceMs);
		this.access.revokePlugin(id);
		const data = this.store.uninstall(id);
		return { ...report, data };
	}
}

export const plugins = new PluginRuntime(new PluginStore(path.join(os.homedir(), ".pi-mobile", "plugins")));
