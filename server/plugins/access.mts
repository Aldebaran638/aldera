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
export type CallContext = PluginSession & { planning: boolean; current: boolean };

export class PluginAccess {
	#grants = new Map<string, Grant>();
	#lookup: (plugin: string) => Connection | undefined;

	constructor(lookup: (plugin: string) => Connection | undefined) {
		this.#lookup = lookup;
	}

	/** Platform-only. A decision names an exact tool and the permissions the user reviewed. */
	grant(target: Target, plugin: string, tool: string, approved: readonly string[]) {
		const connection = this.#lookup(plugin);
		const action = connection?.manifest.tools.find(t => t.id === tool);
		if (!connection?.ready() || target.node !== connection.node || !action || action.permissions.some(p => !approved.includes(p))) {
			throw new Error("Plugin grant rejected");
		}
		for (const grant of this.#grants.values()) {
			const other = grant.target;
			if (sameScope(target, other) && grant.declaration.plugin === plugin && grant.declaration.tool === tool &&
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

	openSession(session: PluginSession) {
		const result: Declaration[] = [];
		for (const { target, declaration, connection, sessions } of this.#grants.values()) {
			if (matches(target, session) && connection.ready()) {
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
		const check = () => {
			const ctx = current();
			const grant = this.#grants.get(generation);
			if (!ctx.current || ctx.planning || !sameScope(ctx, owner) || ctx.sessionId !== owner.sessionId || !grant ||
				!grant.sessions.has(ctx.sessionId) || !matches(grant.target, ctx) || grant.declaration.plugin !== plugin || grant.declaration.tool !== tool ||
				!grant.connection.ready()) throw new Error("Plugin action unavailable or permission revoked");
			return grant;
		};
		return async (input: Record<string, unknown>, approve: (signal: AbortSignal) => Promise<string | undefined>, cancel?: AbortSignal) => {
			const grant = check();
			const signal = AbortSignal.any([grant.controller.signal, ...(cancel ? [cancel] : [])]);
			signal.throwIfAborted();
			const payload = JSON.stringify({ tool, input, sessionId: owner.sessionId, node: owner.node, actor: owner.actor });
			const refusal = await approve(signal);
			if (refusal !== undefined) throw new Error(refusal);
			check();
			signal.throwIfAborted();
			const result = await grant.connection.channel.invoke(payload, signal);
			check();
			signal.throwIfAborted();
			return result;
		};
	}
}

function sameScope(a: PluginScope, b: PluginScope) {
	return a.principal === b.principal && a.workspace === b.workspace && a.actor === b.actor && a.node === b.node;
}

function matches(target: Target, session: PluginSession) {
	return sameScope(target, session) && (target.kind === "new-sessions" || target.sessionId === session.sessionId);
}
