// Worker-side view of an independent PTY host. Never retry a mutation after losing its reply.
import fs from "node:fs";
import path from "node:path";
import { WebSocket } from "ws";
import { Type, type Static } from "typebox";
import { Value } from "typebox/value";
import type { TerminalCommandResult, TerminalInfo } from "./pi.mts";
import type { PluginAccess } from "../plugins/access.mts";

export const interrupted = "终端连接中断，命令结果未知。请先核实，不要重复执行。";
const ownerSchema = Type.Object({ file: Type.String(), sessionId: Type.String(), cwd: Type.String(), anchor: Type.Union([Type.String(), Type.Null()]) });
export type Owner = Static<typeof ownerSchema>;
type NodeLink = NonNullable<ReturnType<PluginAccess["terminalNode"]>>;
type Frame = { kind: "state"; owner: Owner; list: TerminalInfo[]; results: TerminalCommandResult[]; stale?: boolean } |
	{ kind: "reply"; seq: number; value?: unknown; error?: string };

/** Recovery may only consider owners of the connected execution node. */
export async function owners(access: PluginAccess) {
	const node = access.terminalNode();
	if (!node) return [];
	const result: unknown = JSON.parse(await node.channel.invoke('{"op":"owners"}', node.signal));
	if (!Value.Check(Type.Array(ownerSchema), result)) throw new Error(interrupted);
	return result;
}

export interface TerminalSession {
	sessionFile?: string;
	sessionId: string;
	sessionManager: {
		getCwd(): string;
		getBranch(): readonly { id: string }[];
		getLeafId(): string | null;
	};
}

export class TerminalLink {
	private readonly node: NodeLink;
	private stale = false;
	private readonly session: TerminalSession;
	private readonly ownerId: string;
	private readonly changed: () => void;
	private readonly reported = new Set<string>();
	private readonly pending = new Map<number, (value: unknown, error?: string) => void>();
	private seq = 0;
	private socket?: WebSocket;
	private connecting?: Promise<void>;
	private items: TerminalInfo[] = [];
	private results: TerminalCommandResult[] = [];
	private disposed = false;
	lost = false;

	constructor(node: NodeLink, session: TerminalSession, changed: () => void) {
		this.node = node;
		this.session = session;
		this.ownerId = session.sessionId;
		this.changed = changed;
	}

	get active() { return this.items.filter(item => item.state !== "exited").length; }
	get running() { return this.items.filter(item => item.command?.state === "running").length; }
	get transferable() {
		return !this.connecting && (!this.active || (!this.lost && fs.existsSync(this.session.sessionFile!) && !this.node.signal.aborted));
	}

	async attach() {
		this.checkOwner(this.ownerId);
		this.connecting = this.connect("attach").catch(error => {
			this.lost = true;
			throw error;
		}).finally(() => { this.connecting = undefined; });
		await this.connecting;
	}

	private async connect(op: "attach" | "open") {
		const session = this.session;
		const owner: Owner = {
			file: session.sessionFile!, sessionId: session.sessionId, cwd: session.sessionManager.getCwd(),
			anchor: session.sessionManager.getLeafId(),
		};
		const { channel, signal } = this.node;
		const name = await channel.invoke(JSON.stringify({ op, owner, target: this.node.target }), signal);
		if (this.disposed || signal.aborted) throw new Error(interrupted);
		if (op === "attach" && (name === "absent" || name === "lost")) {
			this.lost = name === "lost";
			return;
		}
		if (!/^[a-f0-9]{32}\.pty$/.test(name)) throw new Error(interrupted);
		const address = path.join(path.dirname(this.node.socket), name);
		const stat = fs.lstatSync(address);
		if (!stat.isSocket() || stat.uid !== process.getuid?.()) throw new Error(interrupted);
		await new Promise<void>((resolve, reject) => {
			const socket = new WebSocket(`ws+unix://${address}:/`, "pi-terminal-v1", { handshakeTimeout: 5000 });
			this.socket = socket;
			const timer = setTimeout(() => socket.terminate(), 6000);
			let verified = false;
			socket.on("error", () => socket.terminate());
			socket.on("close", () => {
				clearTimeout(timer);
				reject(new Error(interrupted));
				for (const finish of this.pending.values()) finish(undefined, interrupted);
				this.lost = !!(this.active || this.results.length || this.reported.size || !verified);
				this.socket = undefined;
				if (!this.disposed) this.changed();
			});
			socket.on("message", data => {
				// Only our versioned peer in the guardian's private directory writes these frames.
				let frame: Frame;
				try { frame = JSON.parse(String(data)) as Frame; } catch { return socket.terminate(); }
				if (!frame || frame.kind !== "reply" && frame.kind !== "state") return socket.terminate();
				if (frame.kind === "reply") return this.pending.get(frame.seq)?.(frame.value, frame.error);
				if (!Value.Check(ownerSchema, frame.owner) || !Array.isArray(frame.list) || !Array.isArray(frame.results)) return socket.terminate();
				this.stale = frame.stale === true;
				if (!verified) {
					if (frame.owner.sessionId !== session.sessionId || frame.owner.file !== session.sessionFile ||
						frame.owner.cwd !== session.sessionManager.getCwd() ||
						(frame.owner.anchor && !session.sessionManager.getBranch().some(entry => entry.id === frame.owner.anchor))) return socket.terminate();
					verified = true;
					clearTimeout(timer);
					this.lost = false;
				}
				// 仍在跑旧代码的 PTY 宿主会把已退出的终端留在 list 里；工作进程一律过滤，
				// 退出即从列表消失（没有协议版本的旧宿主没法 retire，只能在这里拦）。
				this.items = frame.list.filter(item => item.state !== "exited");
				this.results = frame.results.filter(item => !this.reported.has(item.id));
				this.changed();
				resolve();
			});
		});
	}

	private request(op: { kind: string; [field: string]: unknown }, signal?: AbortSignal) {
		const socket = this.socket;
		this.checkOwner(this.ownerId);
		if (this.node.signal.aborted || !socket || socket.readyState !== WebSocket.OPEN) throw new Error(interrupted);
		signal?.throwIfAborted();
		const seq = ++this.seq;
		return new Promise<unknown>((resolve, reject) => {
			const cancel = () => {
				if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ seq: 0, op: { kind: "cancel", request: seq } }));
				finish(undefined, "Read cancelled");
			};
			const finish = (value: unknown, error?: string) => {
				clearTimeout(timeout);
				signal?.removeEventListener("abort", cancel);
				this.pending.delete(seq);
				if (error) reject(new Error(error));
				else resolve(value);
			};
			const timeout = setTimeout(() => finish(undefined, interrupted), 20000);
			this.pending.set(seq, finish);
			signal?.addEventListener("abort", cancel, { once: true });
			socket.send(JSON.stringify({ seq, op }));
		});
	}

	private checkOwner(sessionId: string) {
		if (this.disposed || sessionId !== this.ownerId || this.session.sessionId !== this.ownerId) throw new Error("Invalid terminal session");
	}

	async open(sessionId: string, input: { name: string; description: string; cwd: string }, shell?: string, signal?: AbortSignal) {
		this.checkOwner(sessionId);
		if (this.connecting) await this.connecting;
		if (this.lost && this.active) throw new Error(interrupted);
		if (!this.socket) {
			this.connecting ??= this.connect("open").finally(() => { this.connecting = undefined; });
			await this.connecting;
		}
		signal?.throwIfAborted();
		return await this.request({ kind: "open", ...input, shell }) as TerminalInfo;
	}

	list(sessionId: string) {
		this.checkOwner(sessionId);
		return this.items;
	}
	status(sessionId: string, id: string) {
		this.checkOwner(sessionId);
		if (this.lost) throw new Error(interrupted);
		const item = this.items.find(item => item.id === id);
		if (!item) throw new Error("Unknown terminal in this session");
		return item;
	}
	async preview(sessionId: string, id: string) {
		this.checkOwner(sessionId);
		return await this.request({ kind: "preview", id }) as string;
	}
	execute(sessionId: string, id: string, command: string) {
		this.checkOwner(sessionId);
		return this.request({ kind: "execute", id, command });
	}
	write(sessionId: string, id: string, data: string) {
		this.checkOwner(sessionId);
		return this.request({ kind: "write", id, data });
	}
	read(sessionId: string, id: string, offset?: number, waitMs?: number, signal?: AbortSignal) {
		this.checkOwner(sessionId);
		return this.request({ kind: "read", id, offset, waitMs }, signal);
	}
	close(sessionId: string, id: string) {
		this.checkOwner(sessionId);
		return this.request({ kind: "close", id }).then(value => {
			// 最后一个终端退出后，宿主可能还在跑上一版代码；此时重建不会伤到 PTY。
			if (!this.active && this.stale && !this.results.length && !this.reported.size) void this.request({ kind: "retire" }).catch(() => {});
			return value;
		});
	}
	async closeAll() {
		for (const item of this.items) if (item.state !== "exited") await this.close(item.sessionId, item.id);
	}
	completions(sessionId: string) {
		this.checkOwner(sessionId);
		return this.results;
	}
	markReported(ids: string[]) {
		const delivered = this.results.filter(result => ids.includes(result.id)).map(result => result.id);
		if (!delivered.length) return;
		for (const id of delivered) this.reported.add(id);
		this.results = this.results.filter(result => !this.reported.has(result.id));
		void this.request({ kind: "reported", ids: delivered }).then(() => {
			// The ordered state frame removing these IDs precedes the acknowledgement.
			for (const id of delivered) this.reported.delete(id);
		}).catch(() => console.error("终端回执未确认，重连时核对历史"));
	}
	detach() {
		this.disposed = true;
		this.socket?.close();
	}
}
