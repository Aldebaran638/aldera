import assert from "node:assert/strict";
import { once } from "node:events";
import http from "node:http";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { WebSocketServer } from "ws";
import { PluginChannel, type Endpoint } from "../server/plugins/channel.mts";
import { clock, fixture } from "./plugin-fixture.mts";

const token = "fixture-plugin-secret";
async function serve(t: TestContext, transport: Endpoint["transport"]) {
	const socketPath = path.join(fixture(t).root, "service.sock");
	let writes = 0;
	const server = http.createServer((req, res) => {
		if (req.headers.authorization !== `Bearer ${token}`) return res.writeHead(401).end(token);
		if (req.url === "/health") return res.end("ok");
		if (req.url === "/oversize") return res.end("x".repeat(300000));
		if (req.url === "/invoke") writes++;
	});
	const wss = new WebSocketServer({ server, path: "/events" });
	wss.on("connection", (ws, req) => {
		if (req.headers.authorization !== `Bearer ${token}`) return ws.terminate();
		ws.send("ready");
	});
	if (transport === "socket") server.listen(socketPath);
	else server.listen(0, "127.0.0.1");
	await once(server, "listening");
	t.after(() => { for (const ws of wss.clients) ws.terminate(); wss.close(); server.closeAllConnections(); server.close(); });
	const address = server.address();
	assert.ok(address);
	const endpoint: Endpoint = typeof address === "string" ? { transport: "socket", socketPath } : { transport: "http", origin: `http://127.0.0.1:${address.port}` };
	const service = { ...clock.service, transport, realtime: true };
	const channel = new PluginChannel(service, endpoint, token);
	t.after(() => channel.close());
	return { channel, endpoint, service, writes: () => writes };
}

for (const transport of ["socket", "http"] as const) {
	test(`${transport}: authenticated probe, realtime event and immediate disconnect`, { timeout: 5000 }, async t => {
		const { service, endpoint, channel } = await serve(t, transport);
		await channel.health();
		await assert.rejects(new PluginChannel(service, endpoint, "incorrect-token-123").health(), { message: "Plugin request rejected" });
		await assert.rejects(new PluginChannel({ ...service, health: "/oversize" }, endpoint, token).health(), /too large/);
		const event = Promise.withResolvers<string>();
		await channel.subscribe(event.resolve);
		assert.equal(await event.promise, "ready");
		const request = channel.invoke("{}");
		channel.close();
		await assert.rejects(request);
		await assert.rejects(channel.health(), /disconnected/);
	});
}

test("unknown writes never replay; concurrency and circuit limits are per channel", async t => {
	const { service, endpoint, writes, channel } = await serve(t, "http");
	const slow = new PluginChannel(service, endpoint, token, 200);
	const requests = Array.from({ length: 4 }, () => assert.rejects(slow.invoke("{}"), /timeout/));
	await assert.rejects(slow.health(), /busy/);
	await channel.health();
	await Promise.all(requests);
	assert.equal(writes(), 4);
	await assert.rejects(slow.health(), /cooling/);
	await channel.health();
	assert.throws(() => new PluginChannel(service, { transport: "http", origin: "http://example.test" }, token), /HTTPS/);
});
