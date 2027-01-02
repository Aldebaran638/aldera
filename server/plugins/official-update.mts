// Only signed, compatible network adapters may advance in place. Local imports and rollbacks stay pinned.
import { isDeepStrictEqual } from "node:util";
import { catalog, catalogBundle } from "./official-catalog.mts";
import type { PluginManifest } from "./manifest.mts";
import type { PluginStore } from "./store.mts";

export function officialUpdate(store: PluginStore, id: string) {
	const release = store.open(id);
	const current = release.manifest;
	if (
		release.source !== `${id}-${current.version}.json` ||
		current.publisher !== "aldebaran" ||
		current.service.mode !== "external"
	)
		return;
	const next = catalog().find((entry) => entry.id === id);
	if (
		!next?.version ||
		next.status !== "available" ||
		next.version === current.version ||
		release.previous === next.version
	)
		return;
	const [major, minor, patch] = current.version.split(".").map(Number);
	const [a, b, c] = next.version.split(".").map(Number);
	if (major !== a || b < minor || (b === minor && c <= patch)) return;
	return catalogBundle(id, next.sha256);
}

export function requireCompatible(current: PluginManifest, candidate: PluginManifest) {
	if (
		!isDeepStrictEqual(current.service, candidate.service) ||
		!isDeepStrictEqual(current.dependencies, candidate.dependencies) ||
		!isDeepStrictEqual(current.entries, candidate.entries) ||
		!isDeepStrictEqual(current.permissions, candidate.permissions) ||
		current.tools.some((tool) => !candidate.tools.some((next) => isDeepStrictEqual(tool, next))) ||
		candidate.tools.some((tool) => tool.effect !== "read" && !current.tools.some((old) => old.id === tool.id))
	) {
		throw Error("Plugin requires manual review");
	}
}
