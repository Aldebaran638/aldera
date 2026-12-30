// Only throwaway workers and sockets. Lose a real execute reply after the PTY accepts the command.
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { WebSocket } from "ws";
import { TerminalLink } from "../server/agent/terminal-link.mts";
import { PluginRuntime } from "../server/plugins/runtime.mts";
import { fixture } from "./plugin-fixture.mts";
import { terminalFixture } from "./terminal-fixture.mts";

test("lost execute reply, worker exit, frozen candidate, one completion, no replay or reinstall grant", { timeout: 20000 }, async t => {
	const dir = fs.mkdtempSync("/tmp/th-");
	const runtime = new PluginRuntime(fixture(t));
	const { endpoint, token, bytes, pin } = await terminalFixture(t, runtime, dir);
	await runtime.connectExternal("terminal", endpoint, token);
	runtime.grantPage("terminal", "panel", ["process:pty"]);
	const sessionId = "test-session";
	const scope = { sessionId, principal: "test", actor: "ai", node: "host", workspace: dir } as const;
	const generation = runtime.access.grant({ ...scope, kind: "session" }, "terminal", "read", ["process:pty"]);
	runtime.access.openSession(scope);
	const sessionFile = path.join(dir, "session.jsonl");
	fs.writeFileSync(sessionFile, "");
	const connect = async () => {
		const link = new TerminalLink(runtime.access.terminalNode(sessionId)!, { sessionId, sessionFile, sessionManager: {
			getCwd: () => dir, getLeafId: () => null, getBranch: () => [],
		} }, () => {});
		t.after(() => link.detach());
		await link.attach();
		return link;
	};
	const first = await connect();
	const { id } = await first.open(sessionId, { name: "once", description: "handoff", cwd: dir });
	// Disconnect at the state frame, before the following reply can resolve the request.
	const original = WebSocket.prototype.emit;
	const drop = t.mock.method(WebSocket.prototype, "emit", function (this: WebSocket, event: string, ...args: unknown[]) {
		if (event === "message" && JSON.parse(String(args[0])).kind === "reply") { this.terminate(); return true; }
		return Reflect.apply(original, this, [event, ...args]);
	});
	await assert.rejects(first.execute(sessionId, id, "printf x >> count; read line"), /结果未知/);
	drop.mock.restore();
	const witness = await connect();
	const command = witness.status(sessionId, id).command;
	assert.ok(command && command.state === "running");
	await assert.rejects(runtime.disable("terminal"), /活动终端/);
	const worker = async (terminal: ReturnType<PluginRuntime["terminalHandoff"]>) => {
		const child = fork(new URL("./fixtures/terminal-worker.mts", import.meta.url), [runtime.store.root, generation, command.id], {
			env: { HOME: dir, PATH: process.env.PATH, PI_OFFLINE: "1", PI_MOBILE_SOCKET: path.join(dir, "worker.sock") },
		});
		t.after(() => { if (child.connected) child.disconnect(); });
		assert.equal((await once(child, "message"))[0], "ready");
		child.send({ kind: "restore", id: 1, checkpoint: [], terminal });
		assert.deepEqual((await once(child, "message"))[0], { id: 1, sessions: [] });
		return child;
	};
	const old = await worker(runtime.terminalHandoff());
	old.send({ kind: "activate" });
	assert.deepEqual((await once(old, "message"))[0], { ids: [] });
	old.send({ kind: "drain", id: 2 });
	const [state] = await once(old, "message");
	assert.equal(state.id, 2);
	assert.ok(state.terminal);
	const next = await worker(state.terminal);
	old.disconnect();
	await once(old, "exit");
	assert.equal(witness.status(sessionId, id).command?.id, command.id);
	await witness.write(sessionId, id, "done\r");
	for (let n = 0; n < 80 && !witness.completions(sessionId).length; n++) await delay(50);
	assert.deepEqual(witness.completions(sessionId).map(result => result.id), [command.id]);
	for (const ids of [[command.id], []]) {
		next.send({ kind: "activate" });
		assert.deepEqual((await once(next, "message"))[0], { ids });
	}
	await witness.close(sessionId, id);
	assert.equal(fs.readFileSync(path.join(dir, "count"), "utf8"), "x");
	assert.deepEqual((await connect()).completions(sessionId), []);
	next.disconnect();
	await once(next, "exit");
	await runtime.uninstall("terminal");
	runtime.install(pin.source, bytes, pin);
	await assert.rejects(runtime.restoreTerminalHandoff(state.terminal), /安装已变化/);
	assert.deepEqual(runtime.access.openSession(scope), []);
});
