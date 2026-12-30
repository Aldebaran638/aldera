// Generic continuity: explicit cold-start memory and in-memory worker handoff for every plugin.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import { PluginRuntime } from "../server/plugins/runtime.mts";
import { clock, fixture } from "./plugin-fixture.mts";

const page = "<p>saved page</p>";
const manifest = {
	...clock,
	entries: [{ id: "view", title: "Clock page", slot: "apps" as const, page: "ui/clock.html", permissions: [] }],
	tools: [{ id: "now", description: "Read time", effect: "read" as const, permissions: [] }],
};
const bytes = Buffer.from(JSON.stringify([["plugin.json", JSON.stringify(manifest)], ["ui/clock.html", page]]));
const pin = { publisher: manifest.publisher, id: manifest.id, version: manifest.version, source: "local:clock.json",
	sha256: createHash("sha256").update(bytes).digest("hex") };

async function service(t: test.TestContext) {
	let invoked = 0;
	let healthy = true;
	const server = http.createServer((req, res) => {
		if (req.url === "/health") {
			res.writeHead(healthy ? 200 : 503).end("ok");
			return;
		}
		if (req.method === "POST") invoked++;
		res.end("ok");
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	t.after(() => server.close());
	return { origin: `http://127.0.0.1:${(server.address() as { port: number }).port}`, calls: () => invoked, setHealthy: (value: boolean) => { healthy = value; } };
}

test("cold start restores only explicit state and preserves approved entries while offline", async t => {
	const { origin, calls, setHealthy } = await service(t);
	const store = fixture(t);
	const first = new PluginRuntime(store);
	first.install(pin.source, bytes, pin);
	await first.connectExternal("clock", { transport: "http", origin }, "fixture-secret-token", { remember: true });
	first.grantPage("clock", "view", []);
	first.grantTool("clock", "now", []);
	assert.equal(first.details()[0].remembered, true);
	assert.equal(fs.statSync(path.join(store.root, ".remembered.json")).mode & 0o077, 0);
	await first.disable("clock", 0);
	assert.equal(first.details()[0].remembered, false);
	const unremembered = new PluginRuntime(store);
	await unremembered.restoreRemembered();
	assert.equal(unremembered.details()[0].state, "disabled");
	assert.deepEqual(unremembered.entries(), []);

	await unremembered.connectExternal("clock", { transport: "http", origin }, "fixture-secret-token", { remember: true });
	unremembered.grantPage("clock", "view", []);
	unremembered.grantTool("clock", "now", []);
	setHealthy(false);
	const offline = new PluginRuntime(store);
	await offline.restoreRemembered();
	assert.equal(offline.details()[0].state, "offline");
	assert.deepEqual(offline.entries(), [{ plugin: "clock", entry: "view", title: "Clock page", slot: "apps" }]);
	assert.deepEqual(offline.access.pluginGrants("clock"), []);
	setHealthy(true);
	assert.equal(await offline.probe("clock"), true);
	assert.equal(offline.access.pluginGrants("clock").length, 1);
	assert.equal(offline.details()[0].tools[0]?.granted, true);
	offline.revokePage("clock", "view");
	offline.revokeTool("clock", "now");
	await offline.disable("clock", 0);
	const revoked = new PluginRuntime(store);
	await revoked.restoreRemembered();
	assert.equal(revoked.details()[0].state, "disabled");

	await revoked.connectExternal("clock", { transport: "http", origin }, "fixture-secret-token", { remember: true });
	revoked.grantPage("clock", "view", []);
	revoked.grantTool("clock", "now", []);
	revoked.revokePage("clock", "view");
	revoked.revokeTool("clock", "now");
	const cold = new PluginRuntime(store);
	await cold.restoreRemembered();
	assert.equal(cold.details()[0].state, "ready");
	assert.deepEqual(cold.entries(), []);
	assert.deepEqual(cold.access.pluginGrants("clock"), []);
	assert.equal(calls(), 0);
	await cold.disable("clock", 0);
	const afterDisable = new PluginRuntime(store);
	await afterDisable.restoreRemembered();
	assert.equal(afterDisable.details()[0].state, "disabled");

	const reinstall = new PluginRuntime(store);
	await reinstall.connectExternal("clock", { transport: "http", origin }, "fixture-secret-token", { remember: true });
	reinstall.grantTool("clock", "now", []);
	await reinstall.uninstall("clock", 0);
	reinstall.install(pin.source, bytes, pin);
	const reinstalled = new PluginRuntime(store);
	await reinstalled.restoreRemembered();
	assert.equal(reinstalled.details()[0].state, "disabled");
	assert.equal(reinstalled.details()[0].tools[0]?.granted, false);
});

test("normal worker handoff carries every plugin, pages and session grants and clears transient state", async t => {
	const { origin, calls } = await service(t);
	const store = fixture(t);
	const old = new PluginRuntime(store);
	const next = new PluginRuntime(store);
	old.install(pin.source, bytes, pin);
	await old.connectExternal("clock", { transport: "http", origin }, "fixture-secret-token");
	old.grantPage("clock", "view", []);
	const owner = { principal: "p", workspace: "w", node: "host", actor: "ai" as const, sessionId: "session-1" };
	const generation = old.access.grant({ ...owner, kind: "session" }, "clock", "now", []);
	old.access.openSession(owner);
	assert.equal(fs.existsSync(path.join(store.root, ".remembered.json")), false);
	const snapshot = old.pluginHandoff();
	assert.equal(fs.statSync(path.join(store.root, ".handoff.json")).mode & 0o077, 0);
	assert.doesNotMatch(JSON.stringify(old.details()), /fixture-secret-token|127\.0\.0\.1/);
	// Simulate the deployed older supervisor, which forwards sessions but drops the handoff field.
	await next.restorePluginHandoff();
	assert.equal(fs.existsSync(path.join(store.root, ".handoff.json")), false);
	assert.deepEqual(next.pages(), [{ plugin: "clock", entry: "view", title: "Clock page" }]);
	assert.deepEqual(next.openPage("clock", "view"), { title: "Clock page", html: page });
	const [grant] = next.access.pluginGrants("clock");
	assert.equal(grant?.generation, generation);
	assert.deepEqual(grant?.sessions, ["session-1"]);
	assert.equal(next.access.openSession(owner).length, 1);
	assert.equal(calls(), 0);
	await next.disable("clock", 0);
	const rejected = new PluginRuntime(store);
	const stale = structuredClone(snapshot);
	stale.plugins.clock!.install.ino++;
	await assert.rejects(rejected.restorePluginHandoff(stale), /插件安装已变化/);
});

test("revoking a remembered entry or tool updates cold state without disabling the connection", async t => {
	const { origin, calls } = await service(t);
	const store = fixture(t);
	const first = new PluginRuntime(store);
	first.install(pin.source, bytes, pin);
	await first.connectExternal("clock", { transport: "http", origin }, "fixture-secret-token", { remember: true });
	first.grantPage("clock", "view", []);
	first.grantTool("clock", "now", []);
	first.revokePage("clock", "view");
	const afterPage = new PluginRuntime(store);
	await afterPage.restoreRemembered();
	assert.equal(afterPage.details()[0].state, "ready");
	assert.deepEqual(afterPage.entries(), []);
	assert.equal(afterPage.details()[0].tools[0]?.granted, true);
	afterPage.revokeTool("clock", "now");
	const afterTool = new PluginRuntime(store);
	await afterTool.restoreRemembered();
	assert.equal(afterTool.details()[0].state, "ready");
	assert.equal(afterTool.details()[0].tools[0]?.granted, false);
	assert.deepEqual(afterTool.access.pluginGrants("clock"), []);
	assert.equal(calls(), 0);
	await afterTool.disable("clock", 0);
});
