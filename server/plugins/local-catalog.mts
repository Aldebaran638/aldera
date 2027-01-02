// Read checked-out v1 plugin packages from fixed local repositories without executing or enabling them.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parseManifest, type PluginManifest } from "./manifest.mts";
import { localBundle } from "./local-bundle.mts";
import { OFFICIAL_CATALOG } from "./official-catalog.mts";

export type LocalCatalogEntry = {
	id: string; name: string; description: string; publisher: string;
	version?: string; sha256?: string;
	status: "available" | "missing" | "invalid";
	requirements: string[];
	source: string;
};
export type LocalPackage = { manifest: PluginManifest; source: string; bytes: Uint8Array; pin: { id: string; publisher: string; version: string; source: string; sha256: string } };

const expected = new Map<string, { id: string; dir: string }>([
	["browser", { id: "browser", dir: "apps/browser-gateway/aldera" }],
	["search", { id: "search", dir: "apps/search-gateway/aldera" }],
	["searxng", { id: "searxng", dir: "apps/search-gateway/searxng/aldera" }],
	["terminal", { id: "terminal", dir: "apps/terminal-gateway/aldera" }],
	["cockpit", { id: "cockpit", dir: "apps/cockpit-gateway/aldera" }],
	["containers", { id: "containers", dir: "apps/container-gateway/aldera" }],
]);

function official(id: string) {
	return OFFICIAL_CATALOG.find(entry => entry.id === id);
}

function candidateDirs(root: string) {
	const dirs = new Map<string, { dir: string; expectedId?: string }>();
	for (const item of expected.values()) dirs.set(item.id, { dir: path.join(root, item.dir), expectedId: item.id });
	const apps = path.join(root, "apps");
	let entries: fs.Dirent[] = [];
	try { entries = fs.readdirSync(apps, { withFileTypes: true }); } catch { return dirs; }
	for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
		if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
		const dir = path.join(apps, entry.name, "aldera");
		const known = [...dirs.values()].find(item => path.resolve(item.dir) === path.resolve(dir));
		if (known) continue;
		dirs.set(`local:${entry.name}`, { dir });
	}
	return dirs;
}

function sourceLabel(root: string, dir: string) {
	return path.relative(root, dir).split(path.sep).join("/");
}

function readUtf8(file: string) {
	const stat = fs.lstatSync(file);
	if (!stat.isFile() || stat.size > 4 * 1024 * 1024) throw new Error("Invalid local plugin file");
	return new TextDecoder("utf-8", { fatal: true }).decode(fs.readFileSync(file));
}

function readPackage(dir: string, expectedId?: string): LocalPackage {
	if (!fs.lstatSync(dir).isDirectory()) throw new Error("Invalid local plugin directory");
	const raw = readUtf8(path.join(dir, "plugin.json"));
	const manifest = parseManifest(JSON.parse(raw));
	if (expectedId && manifest.id !== expectedId) throw new Error("Local plugin identity mismatch");
	const files: [string, string][] = [["plugin.json", raw]];
	const seen = new Set(["plugin.json"]);
	const add = (file: string) => {
		if (seen.has(file)) return;
		seen.add(file);
		const text = readUtf8(path.join(dir, file));
		if (!text.trim()) throw new Error("Invalid local plugin file");
		files.push([file, text]);
	};
	for (const entry of manifest.entries) add(entry.page);
	if (manifest.service.entry) add(manifest.service.entry);
	const bytes = Buffer.from(JSON.stringify(files));
	if (!bytes.length || bytes.length > 4 * 1024 * 1024) throw new Error("Invalid local plugin bundle");
	const filename = `${manifest.id}.local.json`;
	const bundle = localBundle(filename, bytes.toString("base64"));
	return { manifest, ...bundle };
}

/** List installable local packages plus known sources that are absent or unreadable. */
export function localCatalog(root = path.join(import.meta.dirname, "../..")): LocalCatalogEntry[] {
	const entries: LocalCatalogEntry[] = [];
	const dirs = candidateDirs(root);
	const found = new Map<string, LocalPackage>();
	for (const item of dirs.values()) {
		const source = sourceLabel(root, item.dir);
		const info = item.expectedId ? official(item.expectedId) : undefined;
		try {
			const pkg = readPackage(item.dir, item.expectedId);
			if (found.has(pkg.manifest.id)) throw new Error("Duplicate local plugin");
			found.set(pkg.manifest.id, pkg);
			const known = official(pkg.manifest.id);
			entries.push({ id: pkg.manifest.id, name: known?.name ?? pkg.manifest.name, description: known?.description ?? pkg.manifest.name,
				publisher: pkg.manifest.publisher, version: pkg.manifest.version, sha256: pkg.pin.sha256,
				status: "available", requirements: known?.requirements ?? [`连接已有 ${pkg.manifest.service.transport === "socket" ? "私有 Socket" : "HTTP"} 服务`], source });
		} catch {
			if (!item.expectedId || !info) continue;
			const exists = !!fs.lstatSync(item.dir, { throwIfNoEntry: false });
			entries.push({ id: info.id, name: info.name, description: info.description, publisher: info.publisher,
				status: exists ? "invalid" : "missing", requirements: [...info.requirements], source });
		}
	}
	return entries.sort((left, right) => {
		const ai = OFFICIAL_CATALOG.findIndex(entry => entry.id === left.id);
		const bi = OFFICIAL_CATALOG.findIndex(entry => entry.id === right.id);
		return (ai < 0 ? 999 : ai) - (bi < 0 ? 999 : bi) || left.id.localeCompare(right.id);
	});
}

/** Read the exact local bytes for an available package, never accepting a source path from a client. */
export function localPackage(id: string, root = path.join(import.meta.dirname, "../..")): LocalPackage {
	let found: LocalPackage | undefined;
	for (const item of candidateDirs(root).values()) {
		if (item.expectedId && item.expectedId !== id) continue;
		let pkg: LocalPackage;
		try { pkg = readPackage(item.dir, item.expectedId); } catch { continue; }
		if (pkg.manifest.id !== id) continue;
		if (found) throw new Error("Ambiguous local plugin package");
		found = pkg;
	}
	if (!found || found.pin.sha256 !== createHash("sha256").update(found.bytes).digest("hex")) throw new Error("Plugin local package unavailable");
	return found;
}
