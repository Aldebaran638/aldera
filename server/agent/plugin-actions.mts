// Session metadata freezes declarations only. Authorization and connections stay in the server.
import { Type } from "typebox";
import { Value } from "typebox/value";
import type { AgentSession, ToolUseAction } from "./pi.mts";
import type { Declaration, PluginAccess, PluginSession } from "../plugins/access.mts";

const entryType = "aldera-plugin-tools-v1";
const id = Type.String({ pattern: "^[a-z][a-z0-9-]{0,47}$" });
const schema = Type.Array(Type.Object({
	plugin: id, tool: id, generation: Type.String({ pattern: "^[a-f0-9-]{36}$" }),
	description: Type.String({ minLength: 1, maxLength: 80, pattern: "^[^\\x00-\\x1f\\x7f<>\\u202a-\\u202e\\u2066-\\u2069]+$" }),
}, { additionalProperties: false }));
const parameters = Type.Object({ args: Type.Record(Type.String(), Type.Unknown()) }, { additionalProperties: false });

type Host = {
	principal: string;
	access: PluginAccess;
	current: () => boolean;
	planning: () => boolean;
	approve: (action: string, input: Record<string, unknown>, signal: AbortSignal) => Promise<string | undefined>;
};

export function pluginActions(session: AgentSession, host: Host) {
	const scope = (): PluginSession => ({ principal: host.principal, workspace: session.sessionManager.getCwd(),
		node: "host", actor: "ai", sessionId: session.sessionId });
	const owner = scope();
	const actions = new Map<string, ToolUseAction>();
	for (const declaration of snapshot(session, owner, host.access)) {
		const name = `plugin.${declaration.plugin}.${declaration.tool}`;
		const dispatch = host.access.bind(owner, declaration, () => ({ ...scope(), current: host.current(), planning: host.planning() }));
		actions.set(name, {
			description: declaration.description,
			parameters,
			execute: (input, signal) => {
				const copy = structuredClone(input);
				return dispatch(copy, pending => host.approve(name, copy, pending), signal);
			},
		});
	}
	return actions;
}

function snapshot(session: AgentSession, owner: PluginSession, access: PluginAccess): Declaration[] {
	const entries = session.sessionManager.getEntries();
	const saved = entries.find(e => e.type === "custom" && e.customType === entryType);
	if (saved?.type === "custom") return Value.Check(schema, saved.data) ? saved.data : [];
	// An older transcript without a snapshot predates plugins. Never retrofit its tool table.
	if (entries.some(e => e.type === "message" || e.type === "custom_message" || e.type === "compaction")) return [];
	const declarations = access.openSession(owner);
	session.sessionManager.appendCustomEntry(entryType, declarations);
	return declarations;
}
