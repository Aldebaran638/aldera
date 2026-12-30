// Local checked-out package discovery stays bounded, explicit and installation-only.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { localCatalog, localPackage } from "../server/plugins/local-catalog.mts";
import { PluginRuntime } from "../server/plugins/runtime.mts";
import { fixture } from "./plugin-fixture.mts";

test("local board distinguishes checked-out packages from missing or invalid sources", t => {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "local-plugins-"));
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));
	const demo = path.join(root, "apps/demo/aldera");
	fs.mkdirSync(path.join(demo, "ui"), { recursive: true });
	fs.writeFileSync(path.join(demo, "plugin.json"), JSON.stringify({
		id: "demo", publisher: "example", name: "Demo", version: "1.0.0", protocol: { min: 1, max: 1 }, dependencies: [], data: { version: 1 },
		service: { kind: "service", mode: "external", transport: "http", runtime: "remote", realtime: false, credentialRef: "token", health: "/health" },
		permissions: [], entries: [{ id: "view", title: "Demo view", slot: "apps", page: "ui/view.html", permissions: [] }], tools: [],
	}));
	fs.writeFileSync(path.join(demo, "ui/view.html"), "<p>demo</p>");
	const bad = path.join(root, "apps/browser-gateway/aldera");
	fs.mkdirSync(bad, { recursive: true });
	fs.writeFileSync(path.join(bad, "plugin.json"), "{");
	const list = localCatalog(root);
	const found = list.find(entry => entry.id === "demo");
	assert.equal(found?.status, "available");
	assert.equal(found?.version, "1.0.0");
	assert.match(found?.sha256 ?? "", /^[a-f0-9]{64}$/);
	assert.equal(found?.source, "apps/demo/aldera");
	assert.match(found?.requirements.join(" ") ?? "", /HTTP/);
	const browser = list.find(entry => entry.id === "browser");
	assert.equal(browser?.status, "invalid");
	assert.equal(browser?.source, "apps/browser-gateway/aldera");
	const terminal = list.find(entry => entry.id === "terminal");
	assert.equal(terminal?.status, "missing");
	assert.equal(terminal?.requirements.length, 2);
	assert.throws(() => localPackage("browser", root), /Plugin local package unavailable/);
});

test("installing a local package selects exact validated bytes and leaves it disabled with no grants", t => {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "local-install-"));
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));
	const dir = path.join(root, "apps/demo/aldera");
	fs.mkdirSync(path.join(dir, "ui"), { recursive: true });
	fs.writeFileSync(path.join(dir, "plugin.json"), JSON.stringify({
		id: "demo", publisher: "example", name: "Demo", version: "1.0.0", protocol: { min: 1, max: 1 }, dependencies: [], data: { version: 1 },
		service: { kind: "service", mode: "external", transport: "http", runtime: "remote", realtime: false, credentialRef: "token", health: "/health" },
		permissions: [], entries: [{ id: "view", title: "Demo view", slot: "apps", page: "ui/view.html", permissions: [] }], tools: [],
	}));
	fs.writeFileSync(path.join(dir, "ui/view.html"), "<p>demo</p>");
	const pkg = localPackage("demo", root);
	assert.equal(pkg.manifest.id, "demo");
	assert.equal(pkg.pin.source, "local:demo.local.json");
	assert.equal(pkg.pin.sha256, localCatalog(root).find(entry => entry.id === "demo")?.sha256);
	const runtime = new PluginRuntime(fixture(t));
	runtime.install(pkg.source, pkg.bytes, pkg.pin);
	const detail = runtime.details()[0];
	assert.equal(detail.state, "disabled");
	assert.equal(detail.entries[0]?.granted, false);
	assert.equal(detail.remembered, false);
	assert.ok(detail.missingEnvironment.some(item => item.code === "not-connected"));
	assert.deepEqual(runtime.entries(), []);
});
