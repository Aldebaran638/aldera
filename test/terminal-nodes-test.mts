// Real offline Docker nodes. Only the disposable containers created by this test are removed.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { ContainerChat } from "../server/containers/container-chat.mts";
import { ContainerTerminal, containerOwner } from "../server/containers/container-terminal.mts";
import { PluginRuntime } from "../server/plugins/runtime.mts";
import { fixture } from "./plugin-fixture.mts";
import { terminalFixture } from "./terminal-fixture.mts";

test("two offline nodes, same session paths and terminal names, no host fallback", { timeout: 40000 }, async t => {
	const runtime = new PluginRuntime(fixture(t));
	const dir = fs.mkdtempSync("/tmp/tn-");
	const { endpoint, token } = await terminalFixture(t, runtime, dir);
	await runtime.connectExternal("terminal", endpoint, token);
	const source = path.resolve(import.meta.dirname, "../apps/terminal-gateway");
	const nodes: string[] = [];
	const links: ContainerTerminal[] = [];
	const suffix = randomUUID().slice(0, 8);
	const names = [`ta-${suffix}`, `tb-${suffix}`];
	const owner = (name: string, sessionId: string) => ({ name, sessionId, sessionFile: `/workspace/${sessionId}.jsonl` });
	const connect = async (name: string, sessionId: string) => {
		const link = new ContainerTerminal(runtime, owner(name, sessionId), () => {});
		links.push(link);
		await link.ready;
		return link;
	};
	assert.equal(containerOwner(names[0], { sessionId: "one" }), undefined);
	assert.throws(() => new ContainerTerminal(runtime, owner(names[0], "one"), () => {}), /未授权/);
	runtime.grantPage("terminal", "panel", ["process:pty"]);
	await assert.rejects(connect("../host", "one"));
	await assert.rejects(connect("missing", "one"));
	try {
		for (const name of names) {
			const mount = path.join(dir, `container-${name}`);
			fs.mkdirSync(mount, { mode: 0o700 });
			const target = `container:${name}`;
			const key = createHmac("sha256", token).update(target).digest("hex");
			const id = execFileSync("docker", ["run", "--pull=never", "--rm", "-d", "--network=none", "--read-only", "--cap-drop=ALL", "--security-opt=no-new-privileges", "--pids-limit=128", "--user", `${process.getuid?.()}:${process.getgid?.()}`, "--name", name, "--hostname", name,
				"--tmpfs", "/tmp:rw,mode=1777", "--tmpfs", "/workspace:rw,mode=1777", "-v", `${mount}:/run/term`, "-e", "PI_OFFLINE=1", "-e", "PI_CODING_AGENT_DIR=/tmp/agent",
				"-v", `${source}/src:/opt/term/src:ro`, "-v", `${source}/node_modules:/opt/term/node_modules:ro`, "-v", `${source}/package.json:/opt/term/package.json:ro`,
				"-e", "HOME=/tmp", "-e", "SHELL=/bin/bash", "-e", "TERMINAL_GATEWAY_TOKEN", "-e", `TERMINAL_GATEWAY_NODE=${target}`, "-e", "TERMINAL_GATEWAY_SOCKET=/run/term/node.sock",
				"--entrypoint", "node", "pi-mobile-dev:1", "/opt/term/src/node-agent.ts"], { env: { ...process.env, TERMINAL_GATEWAY_TOKEN: key }, encoding: "utf8", timeout: 15000 }).trim();
			nodes.push(id);
			for (let n = 0; n < 100 && !fs.existsSync(path.join(mount, "node.sock")); n++) await delay(50);
			assert.ok(fs.existsSync(path.join(mount, "node.sock")), "private node socket");
		}
		const chat = new ContainerChat(names[0]);
		try {
			await chat.ensure();
			const rpcOwner = containerOwner(names[0], await chat.state());
			assert.ok(rpcOwner, "RPC returned an actual session id and file");
			const live = new ContainerTerminal(runtime, rpcOwner, () => {});
			links.push(live);
			await live.ready;
			const opened = await live.startTask("same", "rpc", "cat");
			const wrong = new ContainerTerminal(runtime, { ...rpcOwner, sessionId: "not-the-rpc-owner" }, () => {});
			links.push(wrong);
			await assert.rejects(wrong.ready, /中断/);
			await live.closeTerminal(opened.id);
			live.reported();
		} finally { chat.stop(); }
		const a = await connect(names[0], "one");
		const b = await connect(names[0], "two");
		const c = await connect(names[1], "one");
		const terminals = [a,b,c];
		const tasks = await Promise.all(terminals.map(link => link.startTask("same", "isolation", "hostname; cat")));
		for (const [index, link] of terminals.entries()) {
			const task = tasks[index];
			assert.deepEqual(link.list().map(item => item.id), [task.id]);
			for (let n = 0; n < 60 && !(await link.previewTerminal(task.id)).text?.includes(link.owner.name); n++) await delay(50);
			await link.writeTerminal(task.id, `private-${index}\r`);
			for (const other of tasks) if (other !== task) {
				assert.equal((await link.previewTerminal(other.id)).ok, false);
				await assert.rejects(link.writeTerminal(other.id, "unexpected\r"));
				await assert.rejects(link.closeTerminal(other.id));
			}
		}
		await assert.rejects(runtime.uninstall("terminal"), /活动终端/);
		a.detach();
		terminals[0] = await connect(names[0], "one");
		for (const [index, link] of terminals.entries()) {
			const id = tasks[index].id;
			const preview = await link.previewTerminal(id);
			assert.ok(preview.text?.includes(link.owner.name), `expected ${link.owner.name}: ${preview.error ?? preview.text?.slice(-200)}`);
			assert.ok(preview.text.includes(`private-${index}`));
			assert.doesNotMatch(preview.text, /unexpected/);
			for (const other of tasks.keys()) if (other !== index) assert.ok(!preview.text.includes(`private-${other}`));
			await link.interruptTerminal(id);
			for (let n = 0; n < 60 && link.list()[0].commandState === "running"; n++) await delay(50);
			assert.equal(link.list()[0].commandState, "finished");
			link.reported();
			await link.closeTerminal(id);
		}
		runtime.revokePage("terminal", "panel");
		await assert.rejects(b.startTask("same", "revoked", "false"), /授权/);
		await runtime.uninstall("terminal");
	} finally {
		for (const link of links) link.detach();
		for (const id of nodes) execFileSync("docker", ["rm", "-f", id], { timeout: 10000 });
	}
});
