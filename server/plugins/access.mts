// Live, host-issued authorizations. A frozen declaration is never itself a grant.
import { randomUUID } from "node:crypto";
import type { PluginManifest } from "./manifest.mts";
import type { PluginChannel } from "./channel.mts";

export type PluginScope = { principal: string; workspace: string; node: string; actor: "ai" | "human" };
export type PluginSession = PluginScope & { sessionId: string };
export type Declaration = { plugin: string; tool: string; description: string; generation: string };
type Target = PluginScope & ({ kind: "session"; sessionId: string } | { kind: "new-sessions" });
type Connection = { manifest: PluginManifest; channel: PluginChannel; node: string; signal: AbortSignal; ready: () => boolean };
type Grant = { sessions: Set<string>; target: Target; declaration: Declaration; controller: AbortController; connection: Connection };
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

	/** Platform-only. A decision names an exact tool and the permissions the user reviewed. */
	grant(target: Target, plugin: string, tool: string, approved: readonly string[]) {
		const connection = this.#lookup(plugin);
		const action = connection?.manifest.tools.find(t => t.id === tool);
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
		const generation = randomUUID();
		const controller = new AbortController();
		const declaration = { plugin, tool, description: action.description, generation };
		this.#grants.set(generation, { sessions: new Set(), target: { ...target }, controller, connection, declaration });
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
			const done = Promise.withResolvers<void>();
			const call: Call = { plugin, label: `${plugin}.${tool}`, phase: "approve", controller: new AbortController(), done: done.promise, finish: done.resolve };
			this.#calls.add(call);
			try {
				const signal = AbortSignal.any([grant.controller.signal, call.controller.signal, ...(cancel ? [cancel] : [])]);
				signal.throwIfAborted();
				// The browser gateway retains its namespaced v1 wire contract, not model-supplied names.
				const wireTool = plugin === "browser" ? `browser.${tool}` : tool;
				const payload = JSON.stringify({ tool: wireTool, input, sessionId: owner.sessionId, node: owner.node, actor: owner.actor });
				const refusal = await approve(signal);
				if (refusal !== undefined) throw new Error(refusal);
				check(false);
				signal.throwIfAborted();
				call.phase = "invoked";
				let result: string;
				try {
					result = plugin === "browser" ? await grant.connection.channel.invokeBrowser(payload, signal) : await grant.connection.channel.invoke(payload, signal);
				} catch {
					throw new Error("Plugin outcome unknown; not replayed");
				}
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
