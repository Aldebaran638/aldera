// Build both documented examples outside the application and exercise their normal lifecycle.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { localBundle } from "../server/plugins/local-bundle.mts";
import { PluginRuntime } from "../server/plugins/runtime.mts";
import { fixture } from "./plugin-fixture.mts";

const examples = path.resolve("docs/plugin-examples");

test("external examples pack and run without application build changes", async t => {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "plugin-examples-"));
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));
	const bundles = ["icon-clock", "time-tool"].map(id => {
		const output = path.join(root, `${id}.json`);
		execFileSync(process.execPath, ["tools/plugin-bundle.mjs", path.join(examples, id), output]);
		return localBundle(`${id}.json`, fs.readFileSync(output).toString("base64"));
	});
	assert.deepEqual(bundles.map(item => item.pin.id), ["example-clock", "example-time-tool"]);
	const server = http.createServer((req, res) => {
		if (req.headers.authorization !== "Bearer example-token-123456") return res.writeHead(401).end();
		res.end("ok");
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	t.after(() => server.close());
	const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
	const runtime = new PluginRuntime(fixture(t));
	for (const bundle of bundles) runtime.install(bundle.source, bundle.bytes, bundle.pin);
	await runtime.connectExternal("example-clock", { transport: "http", origin }, "example-token-123456");
	runtime.grantPage("example-clock", "clock", []);
	assert.equal(runtime.pages()[0]?.plugin, "example-clock");
	await runtime.connectExternal("example-time-tool", { transport: "http", origin }, "example-token-123456");
	runtime.grantTool("example-time-tool", "now", []);
	assert.equal(runtime.access.openSession({ principal: "p", workspace: "w", node: "host", actor: "ai", sessionId: "s" }).length, 1);
	await runtime.disable("example-clock", 0);
	await runtime.disable("example-time-tool", 0);
	await runtime.uninstall("example-clock");
	await runtime.uninstall("example-time-tool");
	assert.deepEqual(runtime.details(), []);
	assert.equal((await fetch(`${origin}/health`, { headers: { Authorization: "Bearer example-token-123456" } })).status, 200);
});
