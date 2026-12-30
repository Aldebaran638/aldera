// Exercise real signed releases, managed probes and operator-owned external endpoints in isolation.
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import { catalog, catalogBundle } from "../server/plugins/official-catalog.mts";
import { PluginRuntime } from "../server/plugins/runtime.mts";
import { clock, fixture, release } from "./plugin-fixture.mts";

test("signed mirror: reject unpublished, forged index, wrong source, publisher, stale digest, identity and corrupted bundle", t => {
	const dir = fixture(t).root;
	const runtime = new PluginRuntime(fixture(t));
	const { privateKey, publicKey } = generateKeyPairSync("ed25519");
	const { bytes, pin } = release({ ...clock, id: "search", publisher: "aldebaran" });
	pin.source = "search-1.0.0.json";
	process.env.ALDERA_CATALOG_DIR = dir;
	process.env.ALDERA_CATALOG_PUBLIC_KEY = publicKey.export({ type: "spki", format: "pem" }).toString();
	t.after(() => { delete process.env.ALDERA_CATALOG_DIR; delete process.env.ALDERA_CATALOG_PUBLIC_KEY; });
	function publish(fields: Partial<typeof pin>) {
		const index = Buffer.from(JSON.stringify([{ ...pin, ...fields }]));
		fs.writeFileSync(path.join(dir, "index.json"), index);
		fs.writeFileSync(path.join(dir, "index.sig"), sign(null, index, privateKey));
	}
	publish({ publisher: "other" });
	assert.throws(catalog, /source/);
	publish({ source: "../file" });
	assert.throws(catalog, /source/);
	publish({});
	fs.appendFileSync(path.join(dir, "index.json"), " ");
	assert.throws(catalog, /Untrusted/);
	publish({});
	assert.throws(() => catalogBundle("terminal", pin.sha256), /Unavailable/);
	assert.throws(() => catalogBundle(pin.id, "stale"), /Unavailable/);
	const file = path.join(dir, pin.source);
	fs.writeFileSync(file, "bad");
	const install = () => {
		const item = catalogBundle(pin.id, pin.sha256);
		runtime.install(item.pin.source, item.bytes, item.pin);
	};
	assert.throws(install, /integrity/);
	publish({ version: "2.0.0", source: "search-2.0.0.json" });
	fs.writeFileSync(path.join(dir, "search-2.0.0.json"), bytes);
	assert.throws(install, /identity/);
	assert.deepEqual(runtime.details(), []);
	publish({});
	fs.writeFileSync(file, bytes);
	install();
	assert.equal(runtime.details()[0].state, "disabled");
});

test("managed: reject schema migration, isolate failing probe, serialize switch, back up data and restart previous code", async t => {
	const store = fixture(t);
	const script = fs.readFileSync(new URL("fixtures/plugin-clock/service.mjs", import.meta.url), "utf8");
	const manifest = { ...clock, permissions: ["data:write" as const], service: { ...clock.service, mode: "managed" as const, runtime: "node22" as const, entry: "service/start.mjs" } };
	const v1 = release(manifest, script);
	const v2 = release({ ...manifest, version: "2.0.0" }, script);
	const broken = release({ ...manifest, version: "1.1.0" }, `import fs from 'node:fs'; fs.writeFileSync('state','bad');\n${script.replace('res.end("ok")','res.writeHead(503).end()')}`);
	const runtime = new PluginRuntime(store, [v1, v2, broken].map(item => item.pin.sha256));
	runtime.install(v1.pin.source, v1.bytes, v1.pin);
	const state = path.join(store.open("clock").data, "state");
	fs.writeFileSync(state, "saved");
	await assert.rejects(runtime.changeRelease(release({ ...manifest, version: "3.0.0", data: { version: 2 } }, script), v1.pin.sha256, []), /手动迁移/);
	await assert.rejects(runtime.changeRelease(broken, v1.pin.sha256, []), /rejected/);
	assert.equal(store.open("clock").sha256, v1.pin.sha256);
	assert.equal(fs.readFileSync(state, "utf8"), "saved");
	const switching = runtime.changeRelease(v2, v1.pin.sha256, []);
	await assert.rejects(runtime.uninstall("clock"), /progress/);
	assert.throws(() => runtime.clearData("clock"));
	await switching;
	assert.equal(store.open("clock").sha256, v2.pin.sha256);
	assert.equal(fs.readFileSync(path.join(store.root, "clock", `backup-${v1.pin.sha256}`, "state"), "utf8"), "saved");
	await runtime.changeRelease(store.previous("clock"), v2.pin.sha256, []);
	assert.equal(store.open("clock").sha256, v1.pin.sha256);
	await runtime.startManaged("clock");
	try { assert.equal(await runtime.probe("clock"), true); }
	finally { await runtime.disable("clock", 0); }
	assert.equal(fs.readFileSync(state, "utf8"), "saved");
});

test("external: no switch without exact approval, no inherited grants, no service lifecycle calls", async t => {
	const requests: string[] = [];
	const server = http.createServer((req, res) => { requests.push(`${req.method} ${req.url}`); res.end(); });
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	t.after(() => { server.close(); });
	const origin = `http://127.0.0.1:${(server.address() as {port:number}).port}`;
	const runtime = new PluginRuntime(fixture(t));
	const v1 = release();
	const v2 = release({ ...clock, version: "2.0.0", permissions: ["workspace:read"] });
	runtime.install(v1.pin.source, v1.bytes, v1.pin);
	await runtime.connectExternal("clock", { transport: "http", origin }, "fixture-token-123456");
	runtime.grantTool("clock", "now", []);
	const { expected, added } = runtime.review(v2);
	assert.deepEqual(added, ["workspace:read"]);
	await assert.rejects(runtime.changeRelease(v2, expected, added), /停用/);
	await runtime.disable("clock", 0);
	for (const approval of [[], ["workspace:write"]]) await assert.rejects(runtime.changeRelease(v2, expected, approval), /未批准/);
	assert.equal(runtime.details()[0].digest, expected);
	await runtime.changeRelease(v2, expected, added);
	assert.equal(runtime.details()[0].tools[0].granted, false);
	await assert.rejects(runtime.reconnect("clock"), /remembered/);
	await runtime.uninstall("clock");
	assert.equal((await fetch(`${origin}/health`)).status, 200);
	assert.deepEqual(requests, ["GET /health", "GET /health"]);
});
