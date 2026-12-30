// A real Mobile worker with no Docker executable, no plugin and a loopback-only model fixture.
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import WebSocket from "ws";

test("no Docker: native catalog and chat work, malformed, unavailable and mismatched container targets fail closed", { timeout: 20000 }, async t => {
	const dir = fs.mkdtempSync("/tmp/no-docker-");
	const socketPath = path.join(dir, "mobile.sock");
	const agent = path.join(dir, "agent");
	fs.mkdirSync(agent);
	let requests = 0;
	const model = http.createServer(async (req, res) => {
		for await (const chunk of req) void chunk;
		requests++;
		res.writeHead(200, { "Content-Type": "text/event-stream" });
		for (const choice of [{ delta: { role: "assistant", content: "local-answer" }, finish_reason: null }, { delta: {}, finish_reason: "stop" }]) {
			res.write(`data: ${JSON.stringify({ id: "r", object: "chat.completion.chunk", created: 1, model: "probe", choices: [{ index: 0, ...choice }] })}\n\n`);
		}
		res.end("data: [DONE]\n\n");
	});
	model.listen(0, "127.0.0.1");
	await once(model, "listening");
	fs.writeFileSync(path.join(agent, "models.json"), JSON.stringify({ providers: { stub: {
		baseUrl: `http://127.0.0.1:${model.address().port}/v1`, api: "openai-completions", apiKey: "fixture", models: [{ id: "probe" }],
	} } }));
	fs.writeFileSync(path.join(agent, "settings.json"), JSON.stringify({ defaultProvider: "stub", defaultModel: "probe" }));
	const child = fork(new URL("../server/server.mts", import.meta.url), [], { cwd: dir, silent: true, env: {
		HOME: dir, PATH: dir, PI_MOBILE_WORKSPACE: dir, PI_MOBILE_SOCKET: socketPath, PI_OFFLINE: "1", PI_CODING_AGENT_DIR: agent,
	} });
	let ws;
	t.after(async () => {
		ws?.terminate();
		if (child.connected) { child.disconnect(); await once(child, "exit"); }
		model.close();
		fs.rmSync(dir, { recursive: true, force: true });
	});
	child.stderr.pipe(process.stderr);
	for (let n = 0; n < 150 && !fs.existsSync(socketPath); n++) await delay(50);
	const token = fs.readFileSync(path.join(dir, ".pi-mobile/token"), "utf8").trim();
	const req = http.get({ socketPath, path: "/api/apps", headers: { Authorization: `Bearer ${token}` } });
	const [res] = await once(req, "response");
	assert.equal(res.statusCode, 200);
	let catalog = "";
	for await (const data of res) catalog += data;
	assert.match(catalog, /lab/);
	ws = new WebSocket(`ws+unix://${socketPath}:/ws?token=${token}`);
	const frames = [];
	ws.on("message", data => frames.push(JSON.parse(String(data))));
	async function until(match) {
		for (let i = 0; i < 100; i++) {
			const frame = frames.find(match);
			if (frame) return frame;
			await delay(50);
		}
		assert.fail(`missing frame: ${frames.map(f => f.type)}`);
	}
	await until(f => f.type === "hello");
	ws.send(JSON.stringify({ type: "open", cwd: dir, requestId: "local" }));
	await until(f => f.type === "hello" && f.requestId === "local");
	ws.send(JSON.stringify({ type: "prompt", text: "fixture" }));
	await until(f => JSON.stringify(f).includes("local-answer"));
	for (const [i, frame] of [
		{ type: "open", cwd: "container:" }, { type: "new-session", cwd: "container:aaa" },
		{ type: "open", cwd: dir, sessionFile: "container:bbb" },
		{ type: "open", cwd: "container:aaa", sessionFile: "container:bbb" },
		{ type: "prompt", sessionFile: "container:aaa", text: "wrong" },
		{ type: "open", cwd: "container:aaa" },
		{ type: "prompt", sessionFile: "container:bbb", text: "wrong" },
		{ type: "prompt", text: "unavailable" },
	].entries()) {
		frames.length = 0;
		ws.send(JSON.stringify({ ...frame, requestId: String(i) }));
		const error = await until(f => f.type === "error");
		assert.match(error.message, /容器/);
	}
	assert.equal(requests, 1);
});
