// Local socket, throwaway HOME and independent execution node; no production credentials.
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import path from "node:path";
import type { TestContext } from "node:test";
import type { PluginRuntime } from "../server/plugins/runtime.mts";

export async function terminalFixture(t: TestContext, runtime: PluginRuntime, dir: string) {
	const socketPath = path.join(dir, "node.sock");
	const env = { HOME: dir, PATH: process.env.PATH, SHELL: "/bin/bash" };
	const base = new URL("../apps/terminal-gateway/", import.meta.url);
	const bytes = Buffer.from(JSON.stringify(["plugin.json", "ui/terminal.html"].map(file => [file, fs.readFileSync(new URL(`aldera/${file}`, base), "utf8")])));
	const pin = { source: "fixture", publisher: "aldebaran", id: "terminal", version: "0.1.0", sha256: createHash("sha256").update(bytes).digest("hex") };
	runtime.install(pin.source, bytes, pin);
	assert.throws(() => runtime.grantTool("terminal", "open", ["process:pty"]));
	const token = randomBytes(32).toString("hex");
	const node = fork(new URL("src/node-agent.ts", base), [], { env: { ...env, TERMINAL_GATEWAY_TOKEN: token, TERMINAL_GATEWAY_SOCKET: socketPath } });
	t.after(async () => {
		try { if (runtime.status().some(item => item.state === "ready")) await runtime.disable("terminal"); }
		finally {
			if (node.exitCode === null && node.signalCode === null) { node.kill(); await once(node, "exit"); }
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});
	await once(node, "message");
	const endpoint = { transport: "socket", socketPath } as const;
	return { endpoint, token, pin, bytes, node };
}
