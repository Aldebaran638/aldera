// Native app routing is split into modules; the compatibility facade keeps the old appResponse contract.
import assert from "node:assert/strict";
import http from "node:http";
import { once } from "node:events";
import { test } from "node:test";
import { appResponse, DEFAULT_GRANT, enabledApps, type SessionLookup } from "../server/apps.mts";
import { appRequestAllowed, postGuardNativeRoutes, preGuardNativeRoutes } from "../server/native/registry.mts";
import { handleAppListRoute } from "../server/native/routes/app-list.mts";

const request = (method: string) => ({ method, headers: {} }) as unknown as http.IncomingMessage;

test("native route registry separates pre/post guard handlers and preserves request gating", async () => {
	assert.ok(preGuardNativeRoutes.length >= 3);
	assert.ok(postGuardNativeRoutes.length >= 9);
	assert.equal(typeof handleAppListRoute, "function");
	assert.deepEqual(enabledApps("anonymous"), []);
	const apps = enabledApps("authenticated", DEFAULT_GRANT + ".fixture-missing");
	assert.ok(apps.includes("container") && apps.includes("lab") && apps.includes("qwen"));
	assert.ok(!apps.includes("cockpit"));

	assert.equal(appRequestAllowed(request("GET"), new URL("http://localhost/api/apps"), false), true);
	assert.equal(appRequestAllowed(request("POST"), new URL("http://localhost/api/apps"), false), false);
	assert.equal(appRequestAllowed(request("GET"), new URL("http://localhost/api/apps/unknown"), false), true);
	assert.equal(appRequestAllowed(request("GET"), new URL("http://localhost/api/apps/unknown?x=1"), false), false);
	assert.equal(appRequestAllowed(request("POST"), new URL("http://localhost/api/apps/feedback"), false), true);
	assert.equal(appRequestAllowed(request("POST"), new URL("http://localhost/api/apps/cockpit/login"), true), true);
	assert.equal(appRequestAllowed(request("POST"), new URL("http://localhost/api/apps/cockpit/login"), false), false);
	assert.equal(appRequestAllowed(request("GET"), new URL("http://localhost/api/apps/cockpit?x=1"), false), false);
});

test("compatibility appResponse keeps auth-independent origin, method, query, and unknown-route behavior", async t => {
	const grantPath = `${DEFAULT_GRANT}.fixture-missing`;
	const noLookup: SessionLookup | undefined = undefined;
	const server = http.createServer(async (req, res) => {
		const result = await appResponse(req, new URL(req.url!, "http://localhost"), "authenticated", grantPath, 18474, noLookup);
		res.writeHead(result.code, { "Content-Type": "application/json" }).end(JSON.stringify(result.body));
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	t.after(() => { server.close(); });
	const address = server.address();
	assert.ok(address && typeof address !== "string");
	const base = `http://127.0.0.1:${address.port}`;
	const list = await (await fetch(`${base}/api/apps`)).json() as { apps: string[] };
	assert.ok(list.apps.includes("container") && list.apps.includes("lab") && !list.apps.includes("cockpit"));
	assert.equal((await fetch(`${base}/api/apps/unknown`)).status, 404);
	assert.equal((await fetch(`${base}/api/apps/unknown`, { method: "POST" })).status, 400);
	assert.equal((await fetch(`${base}/api/apps/unknown?x=1`)).status, 400);
	assert.equal((await fetch(`${base}/api/apps`, { headers: { Origin: "https://foreign.invalid" } })).status, 403);
});
