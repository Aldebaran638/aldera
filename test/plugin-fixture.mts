// Isolated test catalog. No production release pins or real plugin endpoints.
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { PluginStore } from "../server/plugins/store.mts";
import { parseManifest } from "../server/plugins/manifest.mts";

export const clock = parseManifest(JSON.parse(fs.readFileSync(new URL("./fixtures/plugin-clock/plugin.json", import.meta.url), "utf8")));

export function fixture(t: TestContext) {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "plug-"));
	t.after(() => { fs.rmSync(root, { recursive: true, force: true }); });
	return new PluginStore(root);
}

export function release(manifest = clock, script?: string) {
	const files = [["plugin.json", JSON.stringify(manifest)]];
	if (script) files.push(["service/start.mjs", script]);
	const bytes = Buffer.from(JSON.stringify(files));
	const { publisher, id, version } = manifest;
	const pin = { publisher, id, version, source: "fixture", sha256: createHash("sha256").update(bytes).digest("hex") };
	return { bytes, pin };
}
