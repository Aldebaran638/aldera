// Container RPC supplies identity. Only the corresponding node owns and executes PTYs.
import { TerminalLink, interrupted } from "../agent/terminal-link.mts";
import type { PluginRuntime } from "../plugins/runtime.mts";

export type ContainerOwner = { name: string; sessionId: string; sessionFile: string };

export function containerOwner(name: string, state: Record<string, unknown>): ContainerOwner | undefined {
	const { sessionId, sessionFile } = state;
	if (typeof sessionId !== "string" || !sessionId || typeof sessionFile !== "string" || !sessionFile.startsWith("/")) return;
	return { name, sessionId, sessionFile };
}

export class ContainerTerminal {
	readonly owner: ContainerOwner;
	private readonly runtime: PluginRuntime;
	private readonly node: ReturnType<PluginRuntime["containerTerminal"]>;
	private readonly link: TerminalLink;
	readonly ready: Promise<void>;

	constructor(runtime: PluginRuntime, owner: ContainerOwner, changed: () => void) {
		this.runtime = runtime;
		this.owner = owner;
		this.node = runtime.containerTerminal(owner.name);
		this.link = new TerminalLink(this.node, {
			sessionFile: owner.sessionFile, sessionId: owner.sessionId,
			sessionManager: { getCwd: () => "/workspace", getLeafId: () => null, getBranch: () => [] },
		}, changed);
		this.ready = this.link.attach();
	}

	get authorized() {
		const current = this.runtime.access.terminalNode();
		return current?.signal === this.node.signal && current.panel === this.node.panel;
	}

	private get terminal() {
		if (!this.authorized) throw new Error("容器终端授权已失效");
		if (this.link.lost) throw new Error(interrupted);
		return this.link;
	}

	list() {
		return this.terminal.list(this.owner.sessionId).map(t => ({
			id: t.id, name: t.name, description: t.description, cwd: this.node.target,
			state: t.state, commandState: t.command?.state, command: t.command?.command,
			exitCode: t.command?.state === "finished" ? t.command.exitCode : undefined, startedAt: t.startedAt,
		}));
	}

	// These phone-only commands have no host model turn. Acknowledge after publishing their status.
	reported() {
		const ids = this.terminal.completions(this.owner.sessionId).map(result => result.id);
		if (ids.length) this.terminal.markReported(ids);
	}

	async startTask(name: string, description: string, command: string) {
		if (!name.trim() || !description.trim() || !command.trim()) throw new Error("终端名称、描述和命令必填");
		const session = this.owner.sessionId;
		const info = await this.terminal.open(session, { name: name.trim(), description: description.trim(), cwd: "/workspace" });
		await this.terminal.execute(session, info.id, command.trim());
		return { ok: true, id: info.id, state: info.state };
	}

	async previewTerminal(id: string) {
		try {
			const session = this.owner.sessionId;
			const text = await this.terminal.preview(session, id);
			const info = this.terminal.status(session, id);
			return { ok: true, text, state: info.state, commandState: info.command?.state, command: info.command?.command,
				exitCode: info.command?.state === "finished" ? info.command.exitCode : undefined };
		} catch (error) { return { ok: false, error: String(error) }; }
	}

	async getTerminalOutput(id: string) {
		const { text, ...status } = await this.previewTerminal(id);
		return { ...status, output: text };
	}

	async writeTerminal(id: string, data: string): Promise<{ ok: boolean; error?: string }> {
		await this.terminal.write(this.owner.sessionId, id, data);
		return { ok: true };
	}

	interruptTerminal(id: string) { return this.writeTerminal(id, "\x03"); }

	async closeTerminal(id: string) {
		await this.terminal.close(this.owner.sessionId, id);
		return { ok: true };
	}

	detach() {
		this.link.detach();
		this.node.channel.close();
	}
}
