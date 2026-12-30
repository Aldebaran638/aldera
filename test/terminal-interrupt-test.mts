// terminal.interrupt action must exist when terminal.execute reports a running command.
import test from "node:test";
import { terminalFixture } from "./terminal-fixture.mts";
import { fixture } from "./plugin-fixture.mts";
import { PluginRuntime } from "../server/plugins/runtime.mts";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createAgentSession, SessionManager } from "../server/agent/pi.mts";
import { MobileCollaboration } from "../server/agent/collaboration.mts";
import { Handoff } from "../server/sessions/handoff.mts";

process.env.PI_OFFLINE = "1";
test("terminal interrupt through authorized plugin", async t => {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "terminal-interrupt-"));
	process.env.PI_CODING_AGENT_DIR = root;
	const runtime = new PluginRuntime(fixture(t));
	const { endpoint, token } = await terminalFixture(t, runtime, root);
	await runtime.connectExternal("terminal", endpoint, token);
	for (const tool of runtime.details()[0].tools) runtime.grantTool("terminal", tool.id, ["process:pty"]);
	const manager = SessionManager.create(root, path.join(root, "sessions"));
	const { session } = await createAgentSession({ cwd: root, agentDir: root, sessionManager: manager });
	const notices: string[] = [];
	session.sendCustomMessage = async message => {
		notices.push(String(message.content));
		manager.appendCustomMessageEntry(message.customType, message.content, message.display, message.details);
	};
	const mobile = new MobileCollaboration(root, () => () => {}, runtime.access);
	t.after(() => { mobile.detach(); session.dispose(); });
	let hooks: Parameters<typeof session.setInteractiveHooks>[0];
	const install = session.setInteractiveHooks.bind(session);
	session.setInteractiveHooks = value => { hooks = value; install(value); };
	await mobile.attach(session, new Handoff());
	mobile.setPermissionMode("allow");
	assert.ok(hooks);
	const call = async (action: string, input: Record<string, unknown>) =>
		(await hooks.tool.execute("call", { action, input })).details as Record<string, any>;
	try {
		assert.match(hooks.tool.description, /terminal\.interrupt: Send Ctrl-C/);
		const opened = await call("terminal.open", { name: "interrupt", description: "verify interrupt", cwd: root });
		const id = String(opened.id);
		assert.equal(opened.state, "open");
		const running = await call("terminal.execute", { id, command: "sleep 30" });
		assert.equal(running.state, "running");
		await assert.rejects(
			() => call("terminal.execute", { id, command: "printf should-not-run" }),
			(error: Error) => /terminal\.interrupt/.test(error.message),
		);
		await delay(300);
		const interrupted = await call("terminal.interrupt", { id });
		assert.equal(interrupted.ok, true);
		let terminal: Record<string, any> | undefined;
		for (let i = 0; i < 80; i++) {
			const listed = await call("terminal.list", {});
			terminal = (listed.terminals as Record<string, any>[]).find(item => item.id === id);
			if (terminal && terminal.state === "open" && terminal.command?.state !== "running") break;
			await delay(50);
		}
		assert.equal(terminal?.state, "open", "shell stays open after Ctrl+C");
		assert.notEqual(terminal?.command?.state, "running", "running command was interrupted");
		await call("terminal.execute", { id, command: "printf 'after-interrupt-42\\n'" });
		let output = "";
		for (let i = 0; i < 80; i++) {
			const read = await call("terminal.read", { id });
			output = String(read.output ?? "");
			const listed = await call("terminal.list", {});
			const item = (listed.terminals as Record<string, any>[]).find(entry => entry.id === id);
			if (output.includes("after-interrupt-42") && item?.command?.state !== "running") break;
			await delay(50);
		}
		assert.match(output, /after-interrupt-42/);
		await call("terminal.close", { id });
	} finally {
		for (const item of (await call("terminal.list", {})).terminals as Record<string, any>[]) {
			await call("terminal.close", { id: item.id }).catch(() => undefined);
		}
	}
	await delay(100);
	const notice = hooks.takeNotice?.();
	if (notice?.customType === "terminal-command-finished") {
		notices.push(String(notice.content));
		manager.appendCustomMessageEntry(notice.customType, notice.content, notice.display, notice.details);
	}
	assert.equal(notices.filter(text => text.includes("after-interrupt-42")).length, 1);
	mobile.activate();
	await delay(100);
	assert.equal(hooks.takeNotice?.()?.customType === "terminal-command-finished", false);
});
