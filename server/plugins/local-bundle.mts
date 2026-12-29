// Decode and preflight a user-selected local text bundle. Nothing is installed until the caller verifies it.
import { createHash } from "node:crypto";
import path from "node:path";
import { parseManifest } from "./manifest.mts";

export function localBundle(filename: string, data: string) {
	if (typeof filename !== "string" || typeof data !== "string") throw new Error("Malformed plugin bundle");
	if (!data || data.length > 5_600_000 || data.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) throw new Error("Invalid plugin bundle encoding");
	const bytes = Buffer.from(data, "base64");
	if (!bytes.length || bytes.length > 4 * 1024 * 1024) throw new Error("Invalid plugin bundle size");
	let entries: unknown;
	try { entries = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); } catch { throw new Error("Malformed plugin bundle"); }
	if (!Array.isArray(entries)) throw new Error("Malformed plugin bundle");
	const json = entries.find(item => Array.isArray(item) && item[0] === "plugin.json")?.[1];
	if (typeof json !== "string") throw new Error("Missing plugin.json");
	let manifest: ReturnType<typeof parseManifest>;
	try { manifest = parseManifest(JSON.parse(json)); } catch { throw new Error("Invalid plugin.json"); }
	const name = path.basename(filename || "bundle").replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^\.+/, "").slice(0, 80) || "bundle";
	const source = `local:${name}`;
	const pin = { id: manifest.id, publisher: manifest.publisher, version: manifest.version, source,
		sha256: createHash("sha256").update(bytes).digest("hex") };
	return { source, bytes, pin };
}
