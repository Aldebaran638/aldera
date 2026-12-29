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
	entries: [
		{ id: "view", title: "Clock page", slot: "apps" as const, page: "ui/clock.html", permissions: [] },
		{ id: "compose", title: "Clock compose", slot: "composer" as const, page: "ui/clock.html", permissions: [] },
		{ id: "plus", title: "Clock plus", slot: "plus" as const, page: "ui/clock.html", permissions: [] },
		{ id: "settings", title: "Clock settings", slot: "settings" as const, page: "ui/clock.html", permissions: [] },
		{ id: "inbox", title: "Clock inbox", slot: "inbox" as const, page: "ui/clock.html", permissions: [] },
		{ id: "notice", title: "Clock notice", slot: "notification" as const, page: "ui/clock.html", permissions: [] },
	],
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

test("all declared slots share one granted entry registry; pages remain the apps subset", async t => {
	const server = http.createServer((req, res) => res.writeHead(req.url === "/health" ? 200 : 404).end());
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	t.after(() => { server.close(); });
	const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
	const runtime = new PluginRuntime(fixture(t));
	runtime.install(pin.source, bytes, pin);
	await runtime.connectExternal("clock", { transport: "http", origin }, "fixture-secret-token");
	runtime.grantPage("clock", "compose", []);
	runtime.grantPage("clock", "settings", []);
	runtime.grantTool("clock", "set", ["data:write"]);
	assert.equal(runtime.details()[0].tools[0]!.granted, true);
	assert.equal(runtime.details()[0].entries.find(entry => entry.id === "compose")!.granted, true);
	const owner = { principal: "p", workspace: "w", node: "host", actor: "ai" as const, sessionId: "s" };
	assert.ok(runtime.access.openSession(owner).some(tool => tool.tool === "set"));
	assert.deepEqual(runtime.entries(), [
		{ plugin: "clock", entry: "compose", title: "Clock compose", slot: "composer" },
		{ plugin: "clock", entry: "settings", title: "Clock settings", slot: "settings" },
	]);
	assert.deepEqual(runtime.pages(), []);
	assert.deepEqual(runtime.openPage("clock", "settings"), { title: "Clock settings", html: "<p>clock</p>" });
	runtime.revokeTool("clock", "set");
	assert.equal(runtime.details()[0].tools[0]!.granted, false);
	assert.deepEqual(runtime.access.openSession(owner), []);
	runtime.revokePage("clock", "compose");
	assert.deepEqual(runtime.entries().map(item => item.entry), ["settings"]);
	await runtime.disable("clock", 0);
	assert.deepEqual(runtime.entries(), []);
});

test("activity names commands, approvals, takeover and transfer; clear data needs a stopped plugin", async t => {
	const server = http.createServer((req, res) => res.writeHead(req.url === "/health" ? 200 : 404).end());
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	t.after(() => { server.close(); });
	const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
	const runtime = new PluginRuntime(fixture(t));
	runtime.install(pin.source, bytes, pin);
	await runtime.connectExternal("clock", { transport: "http", origin }, "fixture-secret-token");
	const owner = { principal: "p", workspace: "w", node: "host", actor: "ai" as const, sessionId: "s" };
	runtime.access.grant({ ...owner, kind: "session" }, "clock", "set", ["data:write"]);
	const tool = runtime.access.openSession(owner)[0]!;
	const run = runtime.access.bind(owner, tool, () => ({ ...owner, current: true, planning: false }));
	const approval = run({ mode: "ok" }, signal => new Promise<string | undefined>(resolve => {
		signal.addEventListener("abort", () => resolve("cancelled"), { once: true });
	}));
	runtime.reportActivity("clock", "takeover", "takeover", "网页人工接管");
	runtime.reportActivity("clock", "transfer", "transfer", "上传文件");
	assert.throws(() => runtime.clearData("clock"), /disabled/);
	assert.deepEqual(runtime.details()[0].activity.map(item => item.kind).sort(), ["approval", "takeover", "transfer"]);
	const stopping = runtime.disable("clock", 0);
	await assert.rejects(approval, /cancelled/);
	assert.deepEqual(await stopping, { interrupted: 1, uncertain: 0 });
	const data = runtime.store.open("clock").data;
	fs.writeFileSync(path.join(data, "state"), "keep");
	// Data clearing is allowed once stopped, including while still installed.
	runtime.clearData("clock");
	const detail = runtime.details()[0];
	assert.deepEqual(detail.data, { bytes: 0, files: 0 });
	assert.ok(!detail.actions.some(action => action.kind === "clear-data"));
	assert.deepEqual(detail.activity, []);
	assert.match(detail.logs.at(-1)!.message, /已清除/);
});
