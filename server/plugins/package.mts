// Preflight a text bundle against a platform-owned release pin before writing any files.
import { createHash } from "node:crypto";
import { parseManifest, type PluginManifest } from "./manifest.mts";

type ReleasePin = Pick<PluginManifest, "id" | "publisher" | "version"> & { source: string; sha256: string };

export function verifyPluginPackage(source: string, bytes: Uint8Array, pin: ReleasePin, installed: readonly PluginManifest[]) {
	// The caller supplies the actual final source and an independently trusted catalog or local approval.
	if (!source || source !== pin.source) throw new Error("Untrusted plugin source");
	if (!bytes.length || bytes.length > 4 * 1024 * 1024) throw new Error("Invalid bundle size");
	const snapshot = Buffer.from(bytes);
	if (createHash("sha256").update(snapshot).digest("hex") !== pin.sha256) throw new Error("Plugin integrity mismatch");
	const files = decodeFiles(snapshot);
	const json = files.get("plugin.json");
	if (!json || Buffer.byteLength(json) > 65536) throw new Error("Missing or oversized plugin.json");
	let raw: unknown;
	try { raw = JSON.parse(json); } catch { throw new Error("Malformed plugin.json"); }
	const manifest = parseManifest(raw);
	if (manifest.publisher !== pin.publisher || manifest.id !== pin.id || manifest.version !== pin.version) {
		throw new Error("Plugin release identity mismatch");
	}
	const expected = new Set(["plugin.json", ...manifest.entries.map(e => e.page)]);
	if (manifest.service.entry) expected.add(manifest.service.entry);
	if (files.size !== expected.size || [...expected].some(file => !files.get(file)?.trim())) {
		throw new Error("Missing or undeclared plugin file");
	}
	checkDependencies([...installed, manifest]);
	return { manifest, files, source, sha256: pin.sha256 };
}

// Only literal text files exist in v1: no archive links, modes, extraction commands or install hooks.
function decodeFiles(snapshot: Buffer) {
	let entries: unknown;
	try { entries = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(snapshot)); }
	catch { throw new Error("Malformed plugin bundle"); }
	if (!Array.isArray(entries) || entries.length > 34) throw new Error("Invalid bundle entries");
	const files = new Map<string, string>();
	for (const item of entries) {
		if (!Array.isArray(item) || item.length !== 2 || typeof item[0] !== "string" || typeof item[1] !== "string") {
			throw new Error("Invalid bundle file");
		}
		const [name, text] = item;
		if (!/^(?:plugin\.json|service\/[a-z0-9_-]+\.mjs|ui\/[a-z0-9_-]+\.html)$/.test(name) ||
			/\/(?:con|prn|aux|nul|com[1-9]|lpt[1-9])\./.test(name) || files.has(name)) throw new Error("Unsafe or duplicate plugin path");
		files.set(name, text);
	}
	return files;
}

function checkDependencies(plugins: PluginManifest[]) {
	const registry = new Map<string, PluginManifest>();
	const names = new Set<string>();
	for (const plugin of plugins) {
		const name = plugin.name.normalize("NFKC").toLowerCase();
		if (registry.has(plugin.id) || names.has(name)) throw new Error("Plugin id or name conflict");
		registry.set(plugin.id, plugin);
		names.add(name);
	}
	const visiting = new Set<string>();
	const done = new Set<string>();
	function visit(plugin: PluginManifest) {
		if (done.has(plugin.id)) return;
		if (visiting.has(plugin.id)) throw new Error("Circular plugin dependency");
		visiting.add(plugin.id);
		for (const dependency of plugin.dependencies) {
			const target = registry.get(dependency.id);
			if (!target || target.publisher !== dependency.publisher || target.version !== dependency.version) {
				throw new Error(`Unavailable plugin dependency: ${dependency.id}`);
			}
			visit(target);
		}
		visiting.delete(plugin.id);
		done.add(plugin.id);
	}
	for (const plugin of plugins) visit(plugin);
}
