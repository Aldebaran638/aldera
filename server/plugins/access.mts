// Live, host-issued authorizations. A frozen declaration is never itself a grant.
import { randomUUID } from "node:crypto";
import type { PluginManifest } from "./manifest.mts";
import type { PluginChannel } from "./channel.mts";

export type PluginScope = { principal: string; workspace: string; node: string; actor: "ai" | "human" };
export type PluginSession = PluginScope & { sessionId: string };
export type Declaration = { plugin: string; tool: string; description: string; generation: string };
type Target = PluginScope & ({ kind: "session"; sessionId: string } | { kind: "new-sessions" });
type Connection = { socket?: string; page: (id: string) => string | undefined; manifest: PluginManifest; channel: PluginChannel; node: string; signal: AbortSignal; ready: () => boolean };
type Grant = { sessions: Set<string>; target: Target; declaration: Declaration; permissions: readonly string[]; controller: AbortController; connection: Connection };
export type TransferGrant = { plugin: string; target: Target; generation: string; tool: string; permissions: string[]; sessions: string[] };
type Call = { plugin: string; label: string; phase: "approve" | "invoked"; controller: AbortController; done: Promise<void>; finish: () => void };
export type PluginActivity = { kind: "command" | "approval" | "stream" | "takeover" | "transfer"; label: string };
export type CallContext = PluginSession & { planning: boolean; current: boolean };
export type StopReport = { interrupted: number; uncertain: number };

export class PluginAccess {
	#grants = new Map<string, Grant>();
	#lookup: (plugin: string) => Connection | undefined;
	#retiring = new Set<string>();
	#calls = new Set<Call>();

	constructor(lookup: (plugin: string) => Connection | undefined) {
		this.#lookup = lookup;
	}

	terminalNode(sessionId?: string) {
		const live = this.#lookup("terminal");
		if (!live?.socket || !live.ready() || live.node !== "host" || live.manifest.service.kind !== "node-agent" ||
			!live.manifest.permissions.includes("process:pty") || this.#retiring.has("terminal")) return;
		const panel = live.manifest.entries.some(entry => entry.id === "panel" && entry.permissions.includes("process:pty")) ? live.page("panel") : undefined;
		if (sessionId && !panel && ![...this.#grants.values()].some(grant => grant.declaration.plugin === "terminal" && grant.sessions.has(sessionId))) return;
		return { target: live.node, socket: live.socket, signal: live.signal, channel: live.channel, panel };
	}

	/** Platform-only. A decision names an exact tool and the permissions the user reviewed. */
	grant(target: Target, plugin: string, tool: string, approved: readonly string[]) {
		return this.issue(target, plugin, tool, approved, randomUUID(), []);
	}

	/** Snapshot live decisions for this exact plugin installation; never reconstruct them from a transcript. */
	pluginGrants(plugin?: string): TransferGrant[] {
		const grants: TransferGrant[] = [];
		for (const [generation, grant] of this.#grants) {
			if (plugin && grant.declaration.plugin !== plugin) continue;
			grants.push({ plugin: grant.declaration.plugin, target: grant.target, generation, tool: grant.declaration.tool,
				permissions: [...grant.permissions], sessions: [...grant.sessions] });
		}
		return grants;
	}

	restorePluginGrants(plugin: string, grants: readonly TransferGrant[]) {
		for (const { plugin: owner, target, tool, generation, permissions, sessions } of grants) {
			if (owner !== plugin) throw new Error("Plugin grant mismatch");
			this.issue(target, plugin, tool, permissions, generation, sessions);
		}
	}

	private issue(target: Target, plugin: string, tool: string, approved: readonly string[], generation: string, sessions: string[]) {
		const connection = this.#lookup(plugin);
		const action = connection?.manifest.tools.find(t => t.id === tool);
		if (plugin === "terminal" && (!this.terminalNode() || !action?.permissions.includes("process:pty"))) throw new Error("Invalid terminal grant");
		if (this.#retiring.has(plugin) || !connection?.ready() || target.node !== connection.node || !action || action.permissions.some(p => !approved.includes(p))) {
			throw new Error("Plugin grant rejected");
		}
		for (const grant of this.#grants.values()) {
			const other = grant.target;
			if (scopeOverlaps(target, other) && grant.declaration.plugin === plugin && grant.declaration.tool === tool &&
				(target.kind === "new-sessions" || other.kind === "new-sessions" || target.sessionId === other.sessionId)) {
				throw new Error("Revoke overlapping grant first");
			}
		}
		const controller = new AbortController();
		const declaration = { plugin, tool, description: action.description, generation };
		this.#grants.set(generation, { sessions: new Set(sessions), target: { ...target }, permissions: [...approved], controller, connection, declaration });
		const revoke = () => this.revoke(generation);
		connection.signal.addEventListener("abort", revoke, { once: true });
		controller.signal.addEventListener("abort", () => connection.signal.removeEventListener("abort", revoke), { once: true });
		return generation;
	}

	revoke(generation: string) {
		const grant = this.#grants.get(generation);
		this.#grants.delete(generation);
		grant?.controller.abort();
	}

	/** Active approvals and already-sent calls for a plugin, used to explain stop impact. */
	activity(plugin: string): PluginActivity[] {
		return [...this.#calls].filter(call => call.plugin === plugin).map(call => ({
			kind: call.phase === "approve" ? "approval" : "command", label: call.label,
		}));
	}

	/** Tool ids with at least one live AI grant (including host-wide future-session grants). */
	grantedTools(plugin: string) {
		return [...new Set([...this.#grants.values()].filter(grant => grant.declaration.plugin === plugin).map(grant => grant.declaration.tool))];
	}

	revokeTool(plugin: string, tool: string) {
		for (const [generation, grant] of [...this.#grants]) {
			if (grant.declaration.plugin === plugin && grant.declaration.tool === tool) this.revoke(generation);
		}
	}

	/** Drop all live grants for one plugin, independent of any connection still being open. */
	revokePlugin(plugin: string) {
		for (const [generation, grant] of [...this.#grants]) {
			if (grant.declaration.plugin === plugin) this.revoke(generation);
		}
	}

	/** Stop new calls, let already-sent calls settle briefly, then cancel and report unknown results. */
	async retire(plugin: string, graceMs = 1500): Promise<StopReport> {
		this.#retiring.add(plugin);
		try {
			for (const call of [...this.#calls]) {
				if (call.plugin === plugin && call.phase === "approve") call.controller.abort();
			}
			const invoked = [...this.#calls].filter(call => call.plugin === plugin && call.phase === "invoked");
			if (invoked.length && graceMs > 0) {
				let timer: ReturnType<typeof setTimeout> | undefined;
				await Promise.race([
					Promise.allSettled(invoked.map(call => call.done)),
					new Promise<void>(resolve => { timer = setTimeout(resolve, graceMs); }),
				]);
				if (timer) clearTimeout(timer);
			}
			const remaining = [...this.#calls].filter(call => call.plugin === plugin);
			const uncertain = remaining.filter(call => call.phase === "invoked").length;
			for (const call of remaining) call.controller.abort();
			this.revokePlugin(plugin);
			await Promise.allSettled(remaining.filter(call => call.phase === "invoked").map(call => call.done));
			return { interrupted: remaining.length, uncertain };
		} finally {
			this.#retiring.delete(plugin);
		}
	}

	openSession(session: PluginSession) {
		const result: Declaration[] = [];
		for (const { target, declaration, connection, sessions } of this.#grants.values()) {
			if (!this.#retiring.has(declaration.plugin) && matches(target, session) && connection.ready()) {
				sessions.add(session.sessionId);
				result.push({ ...declaration });
			}
		}
		return result;
	}

	/** Capture the originating session before any queue or approval wait. */
	bind(session: PluginSession, declaration: Declaration, current: () => CallContext) {
		const { sessionId, node, actor } = session;
		const { plugin, tool } = declaration;
		return this.authorize(session, declaration, current, async (channel, input, signal) => {
			if (plugin === "terminal") throw new Error("Terminal requires a session link");
			const wireTool = plugin === "browser" ? `browser.${tool}` : plugin === "search" ? `free-${tool}` : tool;
			const payload = JSON.stringify({ tool: wireTool, input, sessionId, node, actor });
			try {
				if (plugin === "browser") return await channel.invokeBrowser(payload, signal);
				if (plugin === "searxng" || plugin === "search") return await channel.invokeWeb(payload, signal);
				return await channel.invoke(payload, signal);
			} catch {
				throw new Error("Plugin outcome unknown; not replayed");
			}
		});
	}

	/** Terminal operations share the private session socket with the phone, not the generic JSON endpoint. */
	bindTerminal(session: PluginSession, declaration: Declaration, current: () => CallContext,
		execute: (input: Record<string, unknown>, signal: AbortSignal) => unknown) {
		if (declaration.plugin !== "terminal") throw new Error("Invalid terminal declaration");
		return this.authorize(session, declaration, current, (_, input, signal) => execute(input, signal));
	}

	private authorize<T>(session: PluginSession, declaration: Declaration, current: () => CallContext,
		execute: (channel: PluginChannel, input: Record<string, unknown>, signal: AbortSignal) => T) {
		const owner = { ...session };
		const { plugin, tool, generation } = declaration;
		const check = (invoked: boolean) => {
			const ctx = current();
			const grant = this.#grants.get(generation);
			if (!ctx.current || ctx.planning || !sameScope(ctx, owner) || ctx.sessionId !== owner.sessionId || !grant ||
				(!invoked && this.#retiring.has(plugin)) ||
				!grant.sessions.has(ctx.sessionId) || !matches(grant.target, ctx) || grant.declaration.plugin !== plugin || grant.declaration.tool !== tool ||
				!grant.connection.ready()) throw new Error("Plugin action unavailable or permission revoked");
			return grant;
		};
		return async (input: Record<string, unknown>, approve: (signal: AbortSignal) => Promise<string | undefined>, cancel?: AbortSignal) => {
			const grant = check(false);
			const args = structuredClone(input);
			const done = Promise.withResolvers<void>();
			const call: Call = { plugin, label: `${plugin}.${tool}`, phase: "approve", controller: new AbortController(), done: done.promise, finish: done.resolve };
			this.#calls.add(call);
			try {
				const signal = AbortSignal.any([grant.controller.signal, call.controller.signal, ...(cancel ? [cancel] : [])]);
				signal.throwIfAborted();
				const refusal = await approve(signal);
				if (refusal !== undefined) throw new Error(refusal);
				check(false);
				signal.throwIfAborted();
				call.phase = "invoked";
				const result = await execute(grant.connection.channel, args, signal);
				check(true);
				signal.throwIfAborted();
				return result;
			} finally {
				this.#calls.delete(call);
				call.finish();
			}
		};
	}
}

function sameScope(a: PluginScope, b: PluginScope) {
	return a.principal === b.principal && a.workspace === b.workspace && a.actor === b.actor && a.node === b.node;
}

function scopeOverlaps(a: PluginScope, b: PluginScope) {
	const same = (left: string, right: string) => left === right || left === "*" || right === "*";
	return same(a.principal, b.principal) && same(a.workspace, b.workspace) && same(a.actor, b.actor) && same(a.node, b.node);
}

function matches(target: Target, session: PluginSession) {
	const same = (left: string, right: string) => left === right || left === "*" || right === "*";
	return same(target.principal, session.principal) && same(target.workspace, session.workspace) &&
		same(target.actor, session.actor) && same(target.node, session.node) &&
		(target.kind === "new-sessions" || target.sessionId === session.sessionId);
}
