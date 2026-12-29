// Real loopback plugin, isolated store and host-owned scopes for dispatch tests.
import assert from "node:assert/strict";
import { once } from "node:events";
import http from "node:http";
import type { TestContext } from "node:test";
import { PluginRuntime } from "../server/plugins/runtime.mts";
import { clock, fixture, release } from "./plugin-fixture.mts";

export async function setup(t: TestContext) {
	const calls: unknown[] = [];
	const pending = Promise.withResolvers<void>();
	const server = http.createServer(async (req, res) => {
		if (req.url === "/health") return res.end("ok");
		let body = "";
		for await (const chunk of req) body += chunk;
		const request = JSON.parse(body);
		calls.push(request);
		if (request.input.wait) pending.resolve();
		else res.end("fixture-result");
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	const addr = server.address();
	assert.ok(addr && typeof addr !== "string");
	const runtime = new PluginRuntime(fixture(t));
	t.after(async () => { await runtime.disable("clock"); server.closeAllConnections(); server.close(); });
	const { pin, bytes } = release({ ...clock, permissions: ["data:write"], tools: [
		{ id: "set", description: "Set clock", effect: "write", permissions: ["data:write"] },
	] });
	runtime.store.install(pin.source, bytes, pin);
	const enable = () => runtime.enable("clock", { mode: "external", approvedSha256: pin.sha256,
		endpoint: { transport: "http", origin: `http://127.0.0.1:${addr.port}` }, token: "fixture-secret-token" });
	await enable();
	return { runtime, access: runtime.access, enable, calls, pending: pending.promise };
}
