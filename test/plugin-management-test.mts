// Management details expose metadata, data usage, bounded logs and actionable repairs without secrets.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import { localBundle } from "../server/plugins/local-bundle.mts";
import { PluginRuntime } from "../server/plugins/runtime.mts";
import { clock, fixture } from "./plugin-fixture.mts";

const manifest = {
	...clock,
	permissions: ["data:write" as const],
	entries: [{ id: "view", title: "Clock page", slot: "apps" as const, page: "ui/clock.html", permissions: [] }],
	tools: [{ id: "set", description: "Set clock", effect: "write" as const, permissions: ["data:write" as const] }],
};
const bytes = Buffer.from(JSON.stringify([["plugin.json", JSON.stringify(manifest)], ["ui/clock.html", "<p>clock</p>"]]));
const pin = { publisher: manifest.publisher, id: manifest.id, version: manifest.version, source: "local:clock.json",
	sha256: createHash("sha256").update(bytes).digest("hex") };

test("local bundle decodes, validates and installs through the same verified store", t => {
	const decoded = localBundle("clock.json", bytes.toString("base64"));
	assert.deepEqual(decoded.pin, pin);
	assert.deepEqual(decoded.bytes, bytes);
	for (const [name, data] of [["clock.json", "not-base64"], ["clock.json", Buffer.from("[]").toString("base64")],
		["clock.json", Buffer.from(JSON.stringify([["plugin.json", "{}"]])).toString("base64")], ["../x", bytes.toString("base64").slice(0, 10)]] as const) {
		assert.throws(() => localBundle(name, data));
	}
	const runtime = new PluginRuntime(fixture(t));
	runtime.install(decoded.source, decoded.bytes, decoded.pin);
	assert.equal(runtime.details()[0].name, "Clock");
	assert.match(runtime.details()[0].logs.at(-1)!.message, /已安装/);
});

test("details report missing environment, data usage, logs and repairs; no credentials", async t => {
	let healthy = true;
	const server = http.createServer((req, res) => res.writeHead(healthy ? 200 : 503).end());
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	t.after(async () => { server.close(); });
	const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
	const runtime = new PluginRuntime(fixture(t));
	runtime.install(pin.source, bytes, pin);
	let detail = runtime.details()[0];
	assert.equal(detail.state, "disabled");
	assert.deepEqual(detail.missingEnvironment.map(item => item.code), ["not-connected"]);
	assert.deepEqual(detail.actions.map(item => item.kind), ["connect", "uninstall"]);
	assert.deepEqual(detail.data, { bytes: 0, files: 0 });
	const data = runtime.store.open("clock").data;
	fs.writeFileSync(path.join(data, "state.bin"), Buffer.alloc(17));
	assert.deepEqual(runtime.details()[0].data, { bytes: 17, files: 1 });
	assert.doesNotMatch(JSON.stringify(runtime.details()), /fixture-secret-token|socketPath|origin/);
	await runtime.connectExternal("clock", { transport: "http", origin }, "fixture-secret-token");
	detail = runtime.details()[0];
	assert.equal(detail.state, "ready");
	assert.deepEqual(detail.missingEnvironment, []);
	assert.ok(detail.actions.some(item => item.kind === "probe") && detail.actions.some(item => item.kind === "disable"));
	assert.doesNotMatch(JSON.stringify(detail), /fixture-secret-token|socketPath/);
	healthy = false;
	await runtime.probe("clock");
	detail = runtime.details()[0];
	assert.equal(detail.state, "offline");
	assert.ok(detail.missingEnvironment.some(item => item.code === "offline"));
	assert.match(detail.logs.at(-1)!.message, /中断/);
	healthy = true;
	await runtime.probe("clock");
	assert.match(runtime.details()[0].logs.at(-1)!.message, /恢复/);
	await runtime.disable("clock", 0);
	detail = runtime.details()[0];
	assert.equal(detail.state, "disabled");
	assert.match(detail.logs.at(-1)!.message, /已停用/);
	await runtime.uninstall("clock", 0);
	assert.deepEqual(runtime.details(), []);
});

test("managed package without platform approval shows the missing review and only removable", t => {
	const runtime = new PluginRuntime(fixture(t));
	const managed = { ...manifest, service: { ...manifest.service, mode: "managed" as const, runtime: "node22" as const, entry: "service/start.mjs" } };
	const bundle = Buffer.from(JSON.stringify([["plugin.json", JSON.stringify(managed)], ["ui/clock.html", "<p>c</p>"], ["service/start.mjs", "// fixture"]]));
	const sha = createHash("sha256").update(bundle).digest("hex");
	runtime.install("local:x", bundle, { id: managed.id, publisher: managed.publisher, version: managed.version, source: "local:x", sha256: sha });
	const detail = runtime.details()[0];
	assert.ok(detail.missingEnvironment.some(item => item.code === "managed-review"));
	assert.deepEqual(detail.actions.map(item => item.kind), ["uninstall"]);
	const approved = new PluginRuntime(fixture(t), [sha]);
	approved.install("local:x", bundle, { id: managed.id, publisher: managed.publisher, version: managed.version, source: "local:x", sha256: sha });
	assert.ok(approved.details()[0].actions.some(item => item.kind === "start"));
});
