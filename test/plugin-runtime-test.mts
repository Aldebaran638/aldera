import assert from "node:assert/strict";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import { PluginRuntime } from "../server/plugins/runtime.mts";
import { clock, fixture, release } from "./plugin-fixture.mts";

const script = fs.readFileSync(new URL("./fixtures/plugin-clock/service.mjs", import.meta.url), "utf8");
for (const transport of ["socket", "http"] as const) {
	test(`managed ${transport}: explicit approval only, independent lifecycle and persistent data`, async t => {
		const { pin, bytes } = release({ ...clock, service: { ...clock.service, transport, mode: "managed", runtime: "node22", entry: "service/start.mjs" } }, script);
		const runtime = new PluginRuntime(fixture(t), [pin.sha256]);
		t.after(async () => { await runtime.disable(clock.id); });
		runtime.store.install(pin.source, bytes, pin);
		assert.equal(runtime.status()[0].state, "disabled");
		await assert.rejects(runtime.enable(clock.id, { mode: "managed", approvedSha256: "wrong" }), /approved/);
		const binding = { mode: "managed", approvedSha256: pin.sha256 } as const;
		await runtime.enable(clock.id, binding);
		assert.equal(await runtime.probe(clock.id), true);
		const file = path.join(runtime.store.open(clock.id).data, "keep");
		fs.writeFileSync(file, "saved");
		await runtime.disable(clock.id);
		assert.equal(await runtime.probe(clock.id), false);
		assert.equal(fs.readFileSync(file, "utf8"), "saved");
		await runtime.enable(clock.id, binding);
		assert.equal(runtime.status().find(item => item.id === "clock")?.state, "ready");
	});
}

test("search plugin external binding invokes and stops without replay", async t => {
	const manifest = JSON.parse(fs.readFileSync(new URL("../apps/search-gateway/aldera/plugin.json", import.meta.url), "utf8"));
	const { pin, bytes } = release(manifest);
	const runtime = new PluginRuntime(fixture(t));
	let calls = 0;
	const server = http.createServer((req, res) => {
		if (req.url === "/healthz") { res.writeHead(200).end("{}"); return; }
		if (req.url === "/invoke") { calls++; res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ status: 200, body: { enabled: false, model: "", auto: false, threshold: 12000 } })); return; }
		res.writeHead(404).end();
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	const addr = server.address();
	assert.ok(addr && typeof addr !== "string");
	const origin = `http://127.0.0.1:${addr.port}`;
	t.after(async () => { await runtime.disable("search"); server.close(); });
	runtime.store.install(pin.source, bytes, pin);
	await runtime.connectExternal("search", { transport: "http", origin }, "fixture-search-token");
	const raw = await runtime.invoke("search", JSON.stringify({ tool: "reading_settings", input: { op: "get" } }));
	assert.match(raw, /enabled/);
	assert.equal(calls, 1);
	await runtime.disable("search");
	await assert.rejects(runtime.invoke("search", "{}"), /Plugin unavailable/);
	const saved = runtime.store.open("search").data;
	fs.writeFileSync(path.join(saved, "preference"), "kept");
	const removed = await runtime.uninstall("search", 0);
	assert.equal(removed.data, saved);
	assert.equal(runtime.status().length, 0);
	runtime.store.install(pin.source, bytes, pin);
	await runtime.connectExternal("search", { transport: "http", origin }, "fixture-search-token");
	assert.equal((await runtime.probe("search")), true);
	await runtime.disable("search");
	assert.equal(fs.readFileSync(path.join(saved, "preference"), "utf8"), "kept");
});
test("a valid release and user activation cannot authorize third-party host execution", async t => {
	const manifest = { ...clock, service: { ...clock.service, mode: "managed", runtime: "node22", entry: "service/start.mjs" } } as const;
	const approved = release(manifest, script);
	const other = release(manifest, script + "\n// unreviewed release");
	for (const policy of [[], [approved.pin.sha256]]) {
		const runtime = new PluginRuntime(fixture(t), policy);
		runtime.store.install(other.pin.source, other.bytes, other.pin);
		await assert.rejects(runtime.enable(clock.id, { mode: "managed", approvedSha256: other.pin.sha256 }), /external service/);
		assert.equal(runtime.status()[0].state, "disabled");
	}
});

test("external stays running through failures, recovery and disable; managed crash remains local", async t => {
	const broken = release({ ...clock, id: "broken", name: "Broken", service: { ...clock.service, mode: "managed", runtime: "node22", entry: "service/start.mjs" } }, "process.exit(1)");
	const runtime = new PluginRuntime(fixture(t), [broken.pin.sha256]);
	let available = true;
	const server = http.createServer((req, res) => res.writeHead(available ? 200 : 503).end());
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	t.after(async () => { await runtime.disable("clock"); await runtime.disable("broken"); server.close(); });
	const addr = server.address();
	assert.ok(addr && typeof addr !== "string");
	const origin = `http://127.0.0.1:${addr.port}`;
	const { pin, bytes } = release();
	runtime.store.install(pin.source, bytes, pin);
	await assert.rejects(runtime.enable("clock", { mode: "managed", approvedSha256: pin.sha256 }), /approved/);
	await runtime.enable("clock", { mode: "external", approvedSha256: pin.sha256, endpoint: { transport: "http", origin }, token: "fixture-plugin-token" });
	runtime.store.install(broken.pin.source, broken.bytes, broken.pin);
	await assert.rejects(runtime.enable("broken", { mode: "managed", approvedSha256: broken.pin.sha256 }), /failed/);
	assert.equal(await runtime.probe("clock"), true);
	assert.doesNotMatch(JSON.stringify(runtime.status()), /token|127\.0\.0\.1|sha256/);
	available = false;
	assert.equal(await runtime.probe("clock"), false);
	available = true;
	assert.equal(await runtime.probe("clock"), true);
	await runtime.disable("clock");
	assert.equal((await fetch(origin)).status, 200);
	await runtime.connectExternal("clock", { transport: "http", origin }, "fixture-plugin-token");
	await runtime.disable("clock");
	assert.ok(runtime.details().find(item => item.id === "clock")?.actions.some(action => action.kind === "reconnect"));
	await runtime.reconnect("clock");
	assert.equal(runtime.status().find(item => item.id === "clock")?.state, "ready");
	await runtime.disable("clock");
});
