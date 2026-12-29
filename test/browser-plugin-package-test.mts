// Main plugin protocol accepts the gateway's Aldera browser package; the pin is a fixture pin.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { verifyPluginPackage } from "../server/plugins/package.mts";

test("browser gateway Aldera bundle passes main plugin verification and preserves nine tool names", () => {
	const bundle = readFileSync(path.join(import.meta.dirname, "../apps/browser-gateway/aldera/browser.plugin.json"));
	const manifest = JSON.parse(readFileSync(path.join(import.meta.dirname, "../apps/browser-gateway/aldera/plugin.json"), "utf8"));
	const pin = {
		publisher: manifest.publisher,
		id: manifest.id,
		version: manifest.version,
		source: "fixture:browser-gateway",
		sha256: createHash("sha256").update(bundle).digest("hex"),
	};
	const verified = verifyPluginPackage(pin.source, bundle, pin, []);
	assert.equal(verified.manifest.id, "browser");
	assert.equal(verified.manifest.service.mode, "external");
	assert.equal(verified.manifest.service.health, "/healthz");
	assert.deepEqual(verified.manifest.tools.map(tool => tool.id), ["open", "snapshot", "screenshot", "click", "fill", "press", "scroll", "wait", "tabs"]);
	assert.equal(verified.manifest.entries[0]?.bridge, "browser-session");
	assert.equal(verified.manifest.entries[0]?.slot, "composer");
	assert.ok(verified.files.get("ui/browser.html")?.includes("aldera:page:v1"));
});
