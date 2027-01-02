// Session metadata freezes declarations only. Authorization and connections stay in the server.
import { Type } from "typebox";
import { Value } from "typebox/value";
import { browserActions, browserRead } from "../browser/browser-tools.mts";
import { pluginNotice, type NoticeMessage } from "./runtime-notice.mts";
import { webActions } from "./web-actions.mts";
import type { AgentSession, ToolUseAction } from "./pi.mts";
import type { Declaration, PluginAccess, PluginSession } from "../plugins/access.mts";

const screenshot = Type.Object({ data: Type.String({ minLength: 4, pattern: "^/9j/[A-Za-z0-9+/=]*$" }), mimeType: Type.Literal("image/jpeg") });
const entryType = "aldera-plugin-tools-v1";
const id = Type.String({ pattern: "^[a-z][a-z0-9-]{0,47}$" });
const schema = Type.Array(Type.Object({
	plugin: id, tool: id, generation: Type.String({ pattern: "^[a-f0-9-]{36}$" }),
	description: Type.String({ minLength: 1, maxLength: 80, pattern: "^[^\\x00-\\x1f\\x7f<>\\u202a-\\u202e\\u2066-\\u2069]+$" }),
}, { additionalProperties: false }));
const parameters = Type.Object({ args: Type.Record(Type.String(), Type.Unknown()) }, { additionalProperties: false });

type Host = {
	principal: string;
	terminals: ReadonlyMap<string, ToolUseAction>;
	access: PluginAccess;
	current: () => boolean;
	planning: () => boolean;
	approve: (action: string, input: Record<string, unknown>, signal: AbortSignal) => Promise<string | undefined>;
};

export function pluginActions(session: AgentSession, host: Host) {
	const scope = (): PluginSession => ({ principal: host.principal, workspace: session.sessionManager.getCwd(),
		node: "host", actor: "ai", sessionId: session.sessionId });
	const owner = scope();
	let declarations = snapshot(session, owner, host.access);
	const actions = bindActions(session, host, declarations, owner, scope);
	const baseline = [...actions.keys()];
	return {
		actions,
		// createToolUse captures its description once but consults the same map on each call.
		refresh(dispatch: Map<string, ToolUseAction>, messages: readonly NoticeMessage[]) {
			if (!host.current()) return;
			const live = host.access.openSession(owner);
			if (live.length !== declarations.length || live.some((item, i) => item.generation !== declarations[i]?.generation)) {
				const next = bindActions(session, host, live, owner, scope);
				for (const name of actions.keys()) dispatch.delete(name);
				actions.clear();
				for (const [name, action] of next) {
					actions.set(name, action);
					dispatch.set(name, action);
				}
				declarations = live;
			}
			return pluginNotice(messages, baseline, actions);
		},
	};
}

function bindActions(session: AgentSession, host: Host, declarations: Declaration[], owner: PluginSession, scope: () => PluginSession) {
	const browser = new Map(declarations.some(item => item.plugin === "browser") ? browserActions(owner.sessionId) : []);
	const bind = (declaration: Declaration) => host.access.bind(owner, declaration, () => ({ ...scope(), current: host.current(), planning: host.planning() }));
	const actions = webActions(session, declarations, async (source, input, signal) =>
		await bind(source)(input, pending => host.approve(`plugin.${source.plugin}.${source.tool}`, input, pending), signal));
	for (const declaration of declarations) {
		if (declaration.plugin === "terminal") {
			const name = `terminal.${declaration.tool}`;
			const action = host.terminals.get(name);
			if (!action) continue;
			const run = host.access.bindTerminal(owner, declaration, () => ({ ...scope(), current: host.current(), planning: host.planning() }), action.execute);
			actions.set(name, { ...action, execute: (input, signal) => run(input, pending => host.approve(name, input, pending), signal) });
			continue;
		}
		if (declaration.plugin === "search" || declaration.plugin === "searxng") continue;
		const native = declaration.plugin !== "browser" ? undefined :
			declaration.tool === "read" ? browserRead : browser.get(`browser.${declaration.tool}`);
		const name = native ? `browser.${declaration.tool}` : `plugin.${declaration.plugin}.${declaration.tool}`;
		const dispatch = bind(declaration);
		actions.set(name, {
			description: native?.description ?? declaration.description,
			parameters: native?.parameters ?? parameters,
			execute: async (input, signal) => {
				const copy = structuredClone(input);
				const result = await dispatch(copy, pending => host.approve(name, copy, pending), signal);
				if (!native) return result;
				if (name !== "browser.screenshot") return { content: [{ type: "text", text: result }] };
				const image: unknown = JSON.parse(result);
				if (!Value.Check(screenshot, image)) throw new Error("Invalid browser screenshot");
				return { content: [{ type: "image", data: image.data, mimeType: image.mimeType }] };
			},
		});
	}
	return actions;
}

function snapshot(session: AgentSession, owner: PluginSession, access: PluginAccess): Declaration[] {
	const entries = session.sessionManager.getEntries();
	const saved = entries.find(e => e.type === "custom" && e.customType === entryType);
	if (saved?.type === "custom") return Value.Check(schema, saved.data) ? saved.data : [];
	// An older transcript without a snapshot predates plugins. Keep the original prefix empty; live grants arrive in the tail.
	if (entries.some(e => e.type === "message" || e.type === "custom_message" || e.type === "compaction")) return [];
	const declarations = access.openSession(owner);
	session.sessionManager.appendCustomEntry(entryType, declarations);
	return declarations;
}
