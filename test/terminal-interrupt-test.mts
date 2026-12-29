// terminal.interrupt action must exist when terminal.execute reports a running command.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createAgentSession, SessionManager } from "../server/agent/pi.mts";
import { MobileCollaboration } from "../server/agent/collaboration.mts";
import { Handoff } from "../server/sessions/handoff.mts";

process.env.PI_OFFLINE = "1";
const root = fs.mkdtempSync(path.join(os.tmpdir(), "terminal-interrupt-"));
process.env.PI_CODING_AGENT_DIR = root;
try {
	fs.writeFileSync(path.join(root, "models.json"), JSON.stringify({ providers: { fixture: {
		baseUrl: "http://127.0.0.1:1", api: "openai-completions", apiKey: "fixture", models: [{ id: "local" }],
	} } }));
	fs.writeFileSync(path.join(root, "settings.json"), JSON.stringify({ defaultProvider: "fixture", defaultModel: "local" }));
	const manager = SessionManager.create(root, path.join(root, "sessions"));
	manager.appendMessage({ role: "user", content: "hello", timestamp: Date.now() });
	const { session } = await createAgentSession({ cwd: root, agentDir: root, sessionManager: manager });
	const mobile = new MobileCollaboration(root, () => () => {});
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
	console.log("PASS terminal.interrupt action interrupts running command and leaves shell usable");
} finally {
	fs.rmSync(root, { recursive: true, force: true });
}
