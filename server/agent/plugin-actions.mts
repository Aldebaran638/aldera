// Session metadata freezes declarations only. Authorization and connections stay in the server.
import { Type } from "typebox";
import { Value } from "typebox/value";
import { browserActions } from "../browser/browser-tools.mts";
import { registerWebTools } from "./web-tools.mts";
import type { AgentSession, ToolUseAction, ExtensionAPI } from "./pi.mts";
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
	const actions = new Map<string, ToolUseAction>();
	const declarations = snapshot(session, owner, host.access);
	const browser = declarations.some(item => item.plugin === "browser") ? new Map(browserActions(owner.sessionId)) : undefined;
	const search = declarations.filter(item => item.plugin === "search");
	if (search.length) {
		const registrations: Parameters<ExtensionAPI["registerTool"]>[0][] = [];
		registerWebTools(tool => registrations.push(tool), async (path, input, signal) => {
			const declaration = search.find(item => item.tool === (path === "search" ? "web-search" : "web-fetch"));
			if (!declaration) return { ok: false, status: 0, code: "not_configured", message: "搜索插件工具未授权", retryable: false };
			const dispatch = host.access.bind(owner, declaration, () => ({ ...scope(), current: host.current(), planning: host.planning() }));
			const wire = await dispatch(input, pending => host.approve(`plugin.search.${declaration.tool}`, input, pending), signal);
			const parsed: unknown = JSON.parse(wire);
			if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { ok: false, status: 0, code: "invalid_response", message: "搜索插件返回内容格式异常", retryable: false };
			const envelope = parsed as { status?: unknown; body?: unknown };
			const status = typeof envelope.status === "number" ? envelope.status : 500;
			return status === 200 ? { ok: true, data: envelope.body } : { ok: false, status, code: "gateway_error", message: "搜索服务请求失败", retryable: status >= 500 };
		});
		for (const declaration of search) {
			const registration = registrations.find(item => item.name === (declaration.tool === "web-search" ? "web_search" : "web_fetch"));
			if (!registration) continue;
			actions.set(registration.name, {
				description: registration.description,
				parameters: registration.parameters,
				execute: registration.execute,
			});
		}
	}
	for (const declaration of declarations) {
		if (declaration.plugin === "terminal") {
			const name = `terminal.${declaration.tool}`;
			const action = host.terminals.get(name);
			if (!action) continue;
			const run = host.access.bindTerminal(owner, declaration, () => ({ ...scope(), current: host.current(), planning: host.planning() }), action.execute);
			actions.set(name, { ...action, execute: (input, signal) => run(input, pending => host.approve(name, input, pending), signal) });
			continue;
		}
		const native = declaration.plugin === "browser" ? browser?.get(`browser.${declaration.tool}`) :
			declaration.plugin === "search" ? actions.get(declaration.tool) : undefined;
		const name = native ? declaration.tool : `plugin.${declaration.plugin}.${declaration.tool}`;
		const dispatch = host.access.bind(owner, declaration, () => ({ ...scope(), current: host.current(), planning: host.planning() }));
		if (declaration.plugin === "search") continue;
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
	// An older transcript without a snapshot predates plugins. Never retrofit its tool table.
	if (entries.some(e => e.type === "message" || e.type === "custom_message" || e.type === "compaction")) return [];
	const declarations = access.openSession(owner);
	session.sessionManager.appendCustomEntry(entryType, declarations);
	return declarations;
}
