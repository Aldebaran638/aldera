// Minimal independent service: connect, disconnect, graceful stop, unknown outcome, uninstall and reinstall.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import { PluginRuntime } from "../server/plugins/runtime.mts";
import { clock, fixture } from "./plugin-fixture.mts";

test("minimal service lifecycle keeps data, revokes grants, and never replays unknown calls", { timeout: 10000 }, async t => {
	const manifest = {
		...clock,
		permissions: ["data:write" as const],
		entries: [{ id: "view", title: "Clock page", slot: "apps" as const, page: "ui/clock.html", permissions: [] }],
		tools: [{ id: "set", description: "Set clock", effect: "write" as const, permissions: ["data:write" as const] }],
	};
	const page = "<p id=page>minimal clock</p>";
	const bytes = Buffer.from(JSON.stringify([["plugin.json", JSON.stringify(manifest)], ["ui/clock.html", page]]));
	const pin = { publisher: manifest.publisher, id: manifest.id, version: manifest.version, source: "fixture",
		sha256: createHash("sha256").update(bytes).digest("hex") };
	let healthy = true;
	let mode = "ok";
	const requests: unknown[] = [];
	const server = http.createServer(async (req, res) => {
		if (req.url === "/health") return res.writeHead(healthy ? 200 : 503).end();
		let raw = "";
		for await (const chunk of req) raw += chunk;
		const body = JSON.parse(raw);
		requests.push(body);
		if (body.input.mode === "hang") return;
		if (body.input.mode === "slow") await new Promise(resolve => setTimeout(resolve, 120));
		res.end(mode === "slow" && body.input.mode !== "slow" ? "unexpected" : body.input.mode === "slow" ? "slow-done" : "ok");
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	t.after(async () => { server.closeAllConnections(); server.close(); });
	const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
	const runtime = new PluginRuntime(fixture(t));
	t.after(async () => { await runtime.disable(manifest.id, 0); });
	runtime.install(pin.source, bytes, pin);
	const binding = { mode: "external" as const, approvedSha256: pin.sha256, endpoint: { transport: "http" as const, origin }, token: "fixture-plugin-token" };
	await runtime.enable(manifest.id, binding);
	const owner = { principal: "p", workspace: "w", node: "host", actor: "ai" as const, sessionId: "s" };
	const target = { ...owner, kind: "session" as const };
	const grantTool = () => {
		const generation = runtime.access.grant(target, manifest.id, "set", ["data:write"]);
		const tool = runtime.access.openSession(owner)[0];
		assert.ok(tool);
		return { generation, run: runtime.access.bind(owner, tool, () => ({ ...owner, current: true, planning: false })) };
	};
	const allow = async () => undefined;
	let call = grantTool();
	runtime.grantPage(manifest.id, "view", []);
	assert.deepEqual(runtime.pages(), [{ plugin: manifest.id, entry: "view", title: "Clock page" }]);
	assert.deepEqual(runtime.openPage(manifest.id, "view"), { title: "Clock page", html: page });
	assert.equal(await call.run({ mode: "ok" }, allow), "ok");
	assert.equal(await runtime.probe(manifest.id), true);

	// Disconnect: no advertising or execution until the external service recovers; data stays private.
	healthy = false;
	assert.equal(await runtime.probe(manifest.id), false);
	assert.deepEqual(runtime.pages(), [{ plugin: manifest.id, entry: "view", title: "Clock page" }]);
	await assert.rejects(call.run({ mode: "ok" }, allow), /unavailable|revoked/);
	assert.equal(requests.length, 1);
	healthy = true;
	assert.equal(await runtime.probe(manifest.id), true);
	assert.deepEqual(runtime.pages(), [{ plugin: manifest.id, entry: "view", title: "Clock page" }]);
	assert.equal(await call.run({ mode: "ok" }, allow), "ok");
	assert.equal(requests.length, 2);

	// Disable waits for an already-sent call to finish cleanly; new work is refused during the drain.
	const slow = call.run({ mode: "slow" }, allow);
	for (let i = 0; i < 50 && requests.length < 3; i++) await new Promise(resolve => setTimeout(resolve, 5));
	assert.equal(requests.length, 3);
	const stopping = runtime.disable(manifest.id, 1000);
	assert.equal(runtime.status()[0].state, "stopping");
	await assert.rejects(call.run({ mode: "ok" }, allow), /unavailable|revoked/);
	assert.equal(await slow, "slow-done");
	assert.deepEqual(await stopping, { interrupted: 0, uncertain: 0 });
	assert.equal(runtime.status()[0].state, "disabled");
	assert.equal(runtime.status()[0].id, manifest.id);
	const data = runtime.store.open(manifest.id).data;
	fs.writeFileSync(path.join(data, "keep"), "saved");
	assert.equal(requests.length, 3, "no automatic replay during graceful drain");
	assert.equal((await fetch(`${origin}/health`)).status, 200, "external service stayed alive");

	// Timeout after a request was sent is unknown, not retried; data is still present.
	await runtime.enable(manifest.id, binding);
	call = grantTool();
	const hanging = call.run({ mode: "hang" }, allow);
	for (let i = 0; i < 50 && requests.length < 4; i++) await new Promise(resolve => setTimeout(resolve, 5));
	assert.equal(requests.length, 4);
	assert.deepEqual(await runtime.disable(manifest.id, 30), { interrupted: 1, uncertain: 1 });
	await assert.rejects(hanging, /unknown; not replayed/);
	await new Promise(resolve => setTimeout(resolve, 80));
	assert.equal(requests.length, 4, "unknown call was not replayed");

	// Uninstall removes code and grants, retains data, and does not stop the external service.
	const removed = await runtime.uninstall(manifest.id, 0);
	assert.deepEqual({ interrupted: removed.interrupted, uncertain: removed.uncertain }, { interrupted: 0, uncertain: 0 });
	assert.equal(removed.data, data);
	assert.deepEqual(runtime.status(), []);
	assert.equal(fs.readFileSync(path.join(data, "keep"), "utf8"), "saved");
	assert.equal((await fetch(`${origin}/health`)).status, 200);
	await assert.rejects(call.run({ mode: "ok" }, allow), /available|revoked/);
	assert.equal(requests.length, 4);

	// Reinstall creates no grant, restores the same data, and old calls remain dead.
	runtime.install(pin.source, bytes, pin);
	assert.equal(runtime.store.open(manifest.id).data, data);
	assert.equal(runtime.status()[0].state, "disabled");
	assert.equal(fs.readFileSync(path.join(data, "keep"), "utf8"), "saved");
	await runtime.enable(manifest.id, binding);
	assert.deepEqual(runtime.pages(), [], "reinstall does not restore page approval");
	call = grantTool();
	assert.equal(await call.run({ mode: "ok" }, allow), "ok");
	assert.equal(requests.length, 5, "only the new explicitly called request reached the service");
});
