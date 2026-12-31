// Bundled one-tap start: the host probes or launches the local gateway, connects internally, lights entries only, and remembers the binding. Fixtures use temporary homes and fake gateways; nothing touches production services.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ensureBundledService } from "../server/plugins/bundled.mts";
import { PluginRuntime } from "../server/plugins/runtime.mts";
import { fixture } from "./plugin-fixture.mts";

function terminalManifest() {
	return JSON.parse(fs.readFileSync(new URL("../apps/terminal-gateway/aldera/plugin.json", import.meta.url), "utf8"));
}

test("start lights the terminal entry, keeps AI tools off, and is remembered", async t => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bundled-"));
	fs.chmodSync(dir, 0o700);
	const socketPath = path.join(dir, "node.sock");
	const server = http.createServer((req, res) => {
		if (req.url === "/healthz") { res.writeHead(200).end("{}"); return; }
		res.writeHead(404).end();
	});
	server.listen(socketPath);
	t.after(async () => { await new Promise<void>(resolve => server.close(() => resolve())); fs.rmSync(dir, { recursive: true, force: true }); });
	const token = "fixture-terminal-token-0001";
	const runtime = new PluginRuntime(fixture(t), [], {
		hasBundled: () => true,
		ensureBundled: async () => ({ endpoint: { transport: "socket", socketPath }, token }),
	});
	t.after(async () => { await runtime.disable("terminal").catch(() => undefined); });
	const manifest = terminalManifest();
	const bytes = Buffer.from(JSON.stringify([["plugin.json", JSON.stringify(manifest)], ["ui/terminal.html", "<p>terminal</p>"]]));
	const pin = { publisher: manifest.publisher, id: manifest.id, version: manifest.version, source: "fixture", sha256: createHash("sha256").update(bytes).digest("hex") };
	runtime.store.install(pin.source, bytes, pin);
	const before = runtime.details()[0];
	assert.equal(before.state, "disabled");
	assert.equal(before.actions[0].kind, "start");
	assert.equal(before.entries[0].granted, false);
	await runtime.start("terminal");
	const after = runtime.details()[0];
	assert.equal(after.state, "ready");
	assert.equal(after.remembered, true);
	assert.equal(after.entries[0].granted, true);
	assert.ok(after.tools.every(tool => !tool.granted));
	assert.ok(runtime.entries().some(entry => entry.plugin === "terminal" && entry.entry === "panel"));
	await runtime.start("terminal");
	assert.equal(runtime.details()[0].state, "ready");
});

test("ensureBundledService launches a missing local gateway once and reuses its token file", async t => {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "bundled-home-"));
	const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "bundled-ws-"));
	const agentDir = path.join(workspace, "apps/terminal-gateway/src");
	fs.mkdirSync(agentDir, { recursive: true });
	fs.writeFileSync(path.join(agentDir, "node-agent.ts"), `
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
const socket = process.env.TERMINAL_GATEWAY_SOCKET;
const token = process.env.TERMINAL_GATEWAY_TOKEN;
fs.writeFileSync(path.join(path.dirname(socket), "fake.pid"), String(process.pid));
http.createServer((req, res) => {
  if (req.headers.authorization !== "Bearer " + token) { res.writeHead(401).end(); return; }
  if (req.method === "GET" && req.url === "/healthz") { res.end("{}"); return; }
  res.writeHead(404).end();
}).listen(socket);
`);
	t.after(() => {
		try {
			const pid = Number(fs.readFileSync(path.join(root, ".pi-mobile/terminal/fake.pid"), "utf8"));
			if (pid > 1) process.kill(pid, "SIGKILL");
		} catch { /* already gone */ }
		fs.rmSync(root, { recursive: true, force: true });
		fs.rmSync(workspace, { recursive: true, force: true });
	});
	const first = await ensureBundledService("terminal", { home: root, workspace });
	assert.deepEqual(first.endpoint, { transport: "socket", socketPath: path.join(root, ".pi-mobile/terminal/node.sock") });
	const tokenFile = path.join(root, ".pi-mobile/terminal/token");
	assert.equal(fs.lstatSync(tokenFile).mode & 0o777, 0o600);
	assert.match(first.token, /^[A-Za-z0-9._~-]{16,512}$/);
	const pidFile = path.join(root, ".pi-mobile/terminal/fake.pid");
	const pid = fs.readFileSync(pidFile, "utf8");
	const second = await ensureBundledService("terminal", { home: root, workspace });
	assert.equal(second.token, first.token);
	assert.equal(fs.readFileSync(pidFile, "utf8"), pid);
});

test("ensureBundledService fails fast when a listener owns the endpoint but is unhealthy", async t => {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "bundled-sick-"));
	const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "bundled-sick-ws-"));
	const dir = path.join(root, ".pi-mobile", "terminal");
	fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
	fs.writeFileSync(path.join(dir, "token"), "fixture-terminal-token-0002", { mode: 0o600 });
	const socketPath = path.join(dir, "node.sock");
	const server = http.createServer((req, res) => { res.writeHead(503).end("{}"); });
	await new Promise<void>(resolve => server.listen(socketPath, resolve));
	t.after(async () => {
		await new Promise<void>(resolve => server.close(() => resolve()));
		fs.rmSync(root, { recursive: true, force: true });
		fs.rmSync(workspace, { recursive: true, force: true });
	});
	const started = Date.now();
	await assert.rejects(ensureBundledService("terminal", { home: root, workspace }), /正在运行但没有通过健康检查/);
	assert.ok(Date.now() - started < 3000, "does not wait for a second launch");
});

test("unknown plugins have no bundled service", async () => {
	await assert.rejects(ensureBundledService("nope"), /没有本机捆绑服务/);
});
