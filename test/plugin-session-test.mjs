// Capture actual provider payloads on loopback. No external credentials or model requests.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { once } from "node:events";
import test from "node:test";
import { createAgentSession, SessionManager } from "../server/agent/pi.mts";
import { MobileCollaboration } from "../server/agent/collaboration.mts";
import { Handoff } from "../server/sessions/handoff.mts";
import { setup } from "./plugin-access-fixture.mts";
import { fixture } from "./plugin-fixture.mts";

test("real Mobile sessions: frozen provider prefix, approvals, plan gate, revoke, reopen", { timeout: 20000 }, async t => {
	const root = fixture(t).root;
	process.env.PI_OFFLINE = "1";
	process.env.PI_CODING_AGENT_DIR = root;
	const { access, runtime, calls } = await setup(t);
	const requests = [];
	const server = http.createServer(async (req, res) => {
		let raw = "";
		for await (const chunk of req) raw += chunk;
		const { messages, tools } = JSON.parse(raw);
		requests.push({ system: messages[0], tools });
		res.writeHead(200, { "Content-Type": "text/event-stream" });
		const chunk = { id: "r", object: "chat.completion.chunk", created: 1, model: "probe" };
		for (const choice of [{ delta: { role: "assistant", content: "ok" }, finish_reason: null }, { delta: {}, finish_reason: "stop" }]) {
			res.write(`data: ${JSON.stringify({ ...chunk, choices: [{ index: 0, ...choice }] })}\n\n`);
		}
		res.end("data: [DONE]\n\n");
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	t.after(() => server.close());
	fs.writeFileSync(path.join(root, "models.json"), JSON.stringify({ providers: { stub: {
		baseUrl: `http://127.0.0.1:${server.address().port}/v1`, api: "openai-completions", apiKey: "fixture", models: [{ id: "probe" }],
	} } }));
	fs.writeFileSync(path.join(root, "settings.json"), JSON.stringify({ defaultProvider: "stub", defaultModel: "probe" }));
	let dialog = Promise.withResolvers();
	async function open(file) {
		const manager = file ? SessionManager.open(file) : SessionManager.create(root, path.join(root, "sessions"));
		const { session } = await createAgentSession({ cwd: root, agentDir: root, sessionManager: manager });
		const mobile = new MobileCollaboration(root, () => (type, payload) => {
			if (type === "ui-select" && payload.permission) dialog.resolve(payload);
		}, access);
		const install = session.setInteractiveHooks.bind(session);
		let hooks;
		session.setInteractiveHooks = value => { hooks = value; install(value); };
		await mobile.attach(session, new Handoff());
		t.after(() => { mobile.detach(); session.dispose(); });
		return { session, mobile, hooks };
	}
	const old = await open();
	await old.session.prompt("before");
	assert.doesNotMatch(old.hooks.tool.description, /plugin\.clock/);
	const generation = access.grant({ kind: "new-sessions", actor: "ai", principal: root, workspace: root, node: "host" }, "clock", "set", ["data:write"]);
	await old.session.prompt("after");
	assert.deepEqual(requests[0], requests[1]);
	const fresh = await open();
	const { session, mobile, hooks } = fresh;
	assert.match(hooks.tool.description, /plugin\.clock\.set/);
	await session.prompt("new");
	const call = { action: "plugin.clock.set", input: { args: { value: 2 } } };
	const run = () => hooks.tool.execute("invoke-1", call);
	mobile.setPermissionMode("strict");
	await assert.rejects(run(), /denied/);
	mobile.setPermissionMode("ask");
	const first = run();
	const question = await dialog.promise;
	assert.match(question.title, /plugin\.clock\.set/);
	assert.equal(mobile.ui.answer(question.id, "Allow once"), true);
	assert.equal((await first).details, "fixture-result");
	mobile.setPermissionMode("allow");
	await mobile.togglePlanMode();
	assert.match(await hooks.approve("tool_use", call), /Plan mode/);
	await assert.rejects(run(), /unavailable/);
	await mobile.togglePlanMode();
	mobile.setPermissionMode("ask");
	dialog = Promise.withResolvers();
	const waiting = run();
	const stale = await dialog.promise;
	const queued = run();
	access.revoke(generation);
	await Promise.all([assert.rejects(waiting, /cancelled/), assert.rejects(queued, /cancelled/)]);
	assert.equal(mobile.ui.answer(stale.id, "Allow once"), false);
	assert.equal(mobile.ui.pendingCount, 0);
	await runtime.disable("clock");
	await assert.rejects(run(), /revoked/);
	assert.equal(calls.length, 1);
	await session.prompt("revoked");
	assert.equal(requests.length, 4);
	assert.deepEqual(requests[2], requests[3]);
	assert.ok(requests[2].tools.some(tool => tool.function.description.includes("plugin.clock.set")));
	// Chat and ordinary approval still work after the plugin has been stopped.
	mobile.setPermissionMode("ask");
	dialog = Promise.withResolvers();
	const regular = hooks.approve("bash", { command: "printf ok" });
	const regularQuestion = await dialog.promise;
	assert.equal(mobile.ui.answer(regularQuestion.id, "Allow once"), true);
	assert.equal(await regular, undefined);
	const restored = await open(session.sessionFile);
	assert.equal(restored.hooks.tool.description, hooks.tool.description);
	await assert.rejects(restored.hooks.tool.execute("stale", call), /revoked/);
	assert.doesNotMatch((await open()).hooks.tool.description, /plugin\.clock/);
	console.log("PASS serialized system + tools unchanged across grant and revoke; restored declaration denied; service calls=1");
});
