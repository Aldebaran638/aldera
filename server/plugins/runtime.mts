// Platform-only lifecycle API. The phone can read status, not supply origins, grants or credentials.
import os from "node:os";
import path from "node:path";
import { PluginAccess } from "./access.mts";
import type { PluginManifest } from "./manifest.mts";
import { PluginStore } from "./store.mts";
import { type Endpoint, PluginChannel } from "./channel.mts";
import { launchManaged } from "./managed.mts";

type Binding = { mode: "managed"; approvedSha256: string } |
	{ mode: "external"; approvedSha256: string; endpoint: Endpoint; token: string };
type Live = { node: string; manifest: PluginManifest; controller: AbortController; channel?: PluginChannel; state: "starting" | "ready" | "offline" };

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

	constructor(store: PluginStore, managedReleases: readonly string[] = []) {
		this.store = store;
		this.#managedReleases = new Set(managedReleases);
	}

	status() {
		return this.store.list().map(({ id, name, version, service }) => ({
			id, name, version, mode: service.mode, state: this.#live.get(id)?.state ?? "disabled",
		}));
	}

	async enable(id: string, binding: Binding, node = "host") {
		if (this.#live.has(id)) throw new Error("Disconnect plugin first");
		const release = this.store.open(id);
		const { service, dependencies } = release.manifest;
		if (release.sha256 !== binding.approvedSha256 || service.mode !== binding.mode) throw new Error("Plugin binding not approved");
		if (binding.mode === "managed" && !this.#managedReleases.has(release.sha256)) {
			throw new Error("Third-party plugins require an external service");
		}
		if (dependencies.some(dep => this.#live.get(dep.id)?.state !== "ready")) throw new Error("Plugin dependency offline");
		const live: Live = { node, manifest: release.manifest, controller: new AbortController(), state: "starting" };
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
		if (!live?.channel || live.controller.signal.aborted || live.state === "starting") return false;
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

	disable(id: string) {
		const live = this.#live.get(id);
		this.#live.delete(id);
		live?.channel?.close();
		live?.controller.abort();
	}
}

export const plugins = new PluginRuntime(new PluginStore(path.join(os.homedir(), ".pi-mobile", "plugins")));
