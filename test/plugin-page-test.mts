// Page transfer, revocation and frame policy use isolated installed bytes and loopback fixtures.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import http from "node:http";
import test from "node:test";
import { appResponse } from "../server/apps.mts";
import { PluginRuntime, plugins } from "../server/plugins/runtime.mts";
import { enabledApps, DEFAULT_GRANT } from "../server/native/catalog.mts";
import { clock, fixture, release } from "./plugin-fixture.mts";

test("page access requires approval, exact HTML comes from installed release, and disable drops it", async t => {
	const runtime = new PluginRuntime(fixture(t));
	const manifest = { ...clock, permissions: ["network:request"], entries: [{
		id: "view", title: "Clock page", slot: "apps" as const, page: "ui/clock.html", permissions: ["network:request"],
	}] };
	// Build a test bundle with one declared, inert page and no service entry.
	const html = "<p>fixture page</p>";
	const bytes = Buffer.from(JSON.stringify([["plugin.json", JSON.stringify(manifest)], ["ui/clock.html", html]]));
	const pin = { publisher: manifest.publisher, id: manifest.id, version: manifest.version, source: "fixture",
		sha256: createHash("sha256").update(bytes).digest("hex") };
	runtime.store.install("fixture", bytes, pin);
	// Reuse installation policy for an external health endpoint.
	const server = http.createServer((req, res) => req.url === "/health" ? res.end("ok") : res.writeHead(404).end());
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	t.after(async () => { await runtime.disable("clock"); server.close(); });
	const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
	await runtime.enable("clock", { mode: "external", approvedSha256: pin.sha256, endpoint: { transport: "http", origin }, token: "fixture-plugin-token" });
	assert.deepEqual(runtime.pages(), []);
	assert.throws(() => runtime.grantPage("clock", "view", []));
	assert.equal(runtime.openPage("clock", "view"), undefined);
	runtime.grantPage("clock", "view", ["network:request"]);
	assert.deepEqual(runtime.pages(), [{ plugin: "clock", entry: "view", title: "Clock page" }]);
	assert.deepEqual(runtime.openPage("clock", "view"), { title: "Clock page", html });
	runtime.revokePage("clock", "view");
	assert.deepEqual(runtime.pages(), []);
	runtime.grantPage("clock", "view", ["network:request"]);
	await runtime.disable("clock");
	assert.deepEqual(runtime.pages(), []);
	assert.equal(runtime.openPage("clock", "view"), undefined);
});

test("unavailable pages are not advertised and HTML responses carry a sandbox policy", async t => {
	const store = fixture(t);
	const manifest = { ...clock, entries: [{ id: "view", title: "Clock page", slot: "apps" as const, page: "ui/clock.html", permissions: [] }] };
	const bytes = Buffer.from(JSON.stringify([["plugin.json", JSON.stringify(manifest)], ["ui/clock.html", "<p>page</p>"]]));
	const pin = { publisher: manifest.publisher, id: manifest.id, version: manifest.version, source: "fixture",
		sha256: createHash("sha256").update(bytes).digest("hex") };
	store.install(pin.source, bytes, pin);
	t.mock.method(plugins.store, "list", () => store.list());
	const pages = t.mock.method(plugins, "entries", () => [] as { plugin: string; entry: string; title: string; slot: string }[]);
	const open = t.mock.method(plugins, "openPage", () => undefined as { title: string; html: string } | undefined);
	t.mock.method(plugins, "status", () => []);
	const server = http.createServer(async (req, res) => {
		const result = await appResponse(req, new URL(req.url ?? "/", "http://localhost"), "authenticated", DEFAULT_GRANT + ".missing");
		res.writeHead(result.code, { ...(result.headers ?? {}), ...(result.type ? { "Content-Type": result.type } : {}) }).end(
			result.type ? String(result.body) : JSON.stringify(result.body));
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	t.after(() => server.close());
	const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
	assert.deepEqual(await (await fetch(`${base}/api/apps`)).json(), { apps: enabledApps("authenticated", DEFAULT_GRANT + ".missing") });
	assert.equal((await fetch(`${base}/api/apps/plugins/clock/pages/view`)).status, 403);
	assert.deepEqual(await (await fetch(`${base}/api/apps`)).json(), { apps: enabledApps("authenticated", DEFAULT_GRANT + ".missing") });
	const entry = { plugin: "clock", entry: "view", title: "Clock page", slot: "apps" };
	pages.mock.mockImplementation(() => [entry]);
	open.mock.mockImplementation(() => ({ title: "Clock page", html: "<p>page</p>" }));
	assert.deepEqual(await (await fetch(`${base}/api/apps`)).json(), { apps: enabledApps("authenticated", DEFAULT_GRANT + ".missing"), pages: [{ plugin: "clock", entry: "view", title: "Clock page" }], entries: [entry] });
	const frame = await fetch(`${base}/api/apps/plugins/clock/pages/view`);
	assert.equal(frame.status, 200);
	assert.match(frame.headers.get("content-security-policy") ?? "", /sandbox/);
	assert.deepEqual(await frame.json(), { title: "Clock page", html: "<p>page</p>" });
	open.mock.mockImplementation(() => undefined);
	assert.equal((await fetch(`${base}/api/apps/plugins/clock/pages/view`)).status, 403);
	console.log("PASS pages only after grant; exact release HTML; policy header; disable removes page and permission");
});
