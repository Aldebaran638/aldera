import assert from "node:assert/strict";
import { once } from "node:events";
import http from "node:http";
import test from "node:test";
import { appResponse } from "../server/apps.mts";
import { plugins } from "../server/plugins/runtime.mts";
import { fixture, release } from "./plugin-fixture.mts";

test("Mobile app router exposes only same-origin authenticated status, no endpoint or credentials", async t => {
	const store = fixture(t);
	const { pin, bytes } = release();
	store.install(pin.source, bytes, pin);
	t.mock.method(plugins.store, "list", () => store.list());
	const server = http.createServer(async (req, res) => {
		const mode = req.headers.authorization === "fixture" ? "authenticated" : "anonymous";
		const result = await appResponse(req, new URL(req.url, "http://localhost"), mode);
		res.writeHead(result.code).end(JSON.stringify(result.body));
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	t.after(() => server.close());
	const url = `http://127.0.0.1:${server.address().port}/api/apps/plugins`;
	const headers = { authorization: "fixture" };
	assert.equal((await fetch(url)).status, 401);
	assert.equal((await fetch(url, { headers: { ...headers, origin: "https://foreign.invalid" } })).status, 403);
	assert.equal((await fetch(url, { headers, method: "POST" })).status, 400);
	assert.equal((await fetch(`${url}?origin=bad`, { headers })).status, 400);
	assert.deepEqual(await (await fetch(url, { headers })).json(), {
		plugins: [{ id: "clock", name: "Clock", version: "1.0.0", mode: "external", state: "disabled" }],
	});
});
