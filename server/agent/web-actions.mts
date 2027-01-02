// One web action per capability; every leg still has its own frozen grant and approval.
import type { AgentSession, ToolUseAction } from "./pi.mts";
import type { Declaration } from "../plugins/access.mts";
import {
	registerWebTools,
	failureFromResponse,
	truncateToTokens,
	type RequestResult,
	type WebTool,
} from "./web-tools.mts";

type Dispatch = (source: Declaration, input: Record<string, unknown>, signal?: AbortSignal) => Promise<string>;

function parseResponse(raw: string): RequestResult {
	let value: unknown;
	try {
		value = JSON.parse(raw);
	} catch {
		value = null;
	}
	if (
		!value ||
		typeof value !== "object" ||
		!("status" in value) ||
		!("body" in value) ||
		typeof value.status !== "number" ||
		!Number.isInteger(value.status)
	) {
		return { ok: false, status: 0, code: "invalid_response", message: "插件返回格式异常", retryable: false };
	}
	return value.status === 200 ? { ok: true, data: value.body } : failureFromResponse(value.body, value.status);
}

export function webActions(session: AgentSession, sources: Declaration[], dispatch: Dispatch) {
	const actions = new Map<string, ToolUseAction>();
	const find = (plugin: string, tool: string) => sources.find((item) => item.plugin === plugin && item.tool === tool);
	const primary = find("searxng", "web-search");
	const backup = find("search", "web-search");
	const reader = find("search", "web-fetch");
	const open = find("browser", "open");
	const read = find("browser", "read");
	if (!primary && !backup && !reader) return actions;
	const tools: WebTool[] = [];
	registerWebTools(
		(tool) => tools.push(tool),
		async (path, input, signal) => {
			const source = path === "fetch" ? reader : (primary ?? backup);
			if (!source) return { ok: false, status: 0, code: "not_configured", message: "插件未授权", retryable: false };
			const response = parseResponse(await dispatch(source, input, signal));
			if (source !== primary || !backup) return response;
			// Never interpret a denied approval or an ambiguous transport outcome as permission to send to another provider.
			if (response.ok) {
				const data = response.data;
				if (
					!data ||
					typeof data !== "object" ||
					!("results" in data) ||
					!Array.isArray(data.results) ||
					data.results.length
				)
					return response;
			} else if (!response.retryable || response.status === 429) return response;
			signal?.throwIfAborted();
			return parseResponse(await dispatch(backup, input, signal));
		},
		async (url, keyword, maxTokens, signal) => {
			if (!open || !read) return "状态：未补读，需单独授权 browser.open 与 browser.read";
			const target = URL.parse(url);
			if (
				!target ||
				!["http:", "https:"].includes(target.protocol) ||
				target.username ||
				target.password ||
				target.port
			)
				return "状态：不允许浏览器补读该网址";
			const page = JSON.parse(await dispatch(open, { url }, signal));
			if (typeof page?.pageId !== "string" || !page.pageId) throw Error("Invalid browser page");
			if (typeof page.url !== "string" || URL.parse(page.url)?.origin !== target.origin)
				return "状态：浏览器跳转，请确认目标后单独读取";
			const args = { pageId: page.pageId, ...(keyword.length ? { keyword } : {}) };
			const doc = JSON.parse(await dispatch(read, args, signal));
			if (doc?.tabId !== page.pageId || typeof doc.content !== "string" || typeof doc.url !== "string")
				throw Error("Invalid browser document");
			const final = URL.parse(doc.url);
			if (!final || final.origin !== target.origin) return "状态：页面跳转到了其他来源，请确认后单独读取";
			const content = truncateToTokens(doc.content, maxTokens ?? 1800);
			const more = content.truncated
				? "，达到 maxTokens，请用 browser.read 读取"
				: Number.isSafeInteger(doc.nextOffset)
					? `，续读 browser.read offset=${doc.nextOffset}`
					: doc.truncated
						? "，上游已截断"
						: "";
			return `状态：${doc.content ? "已补读" : "未找到正文或关键词"}（浏览器，未调用 AI）\n来源：${doc.url}\npageId=${page.pageId}${more}\n${content.text}`;
		},
	);
	for (const tool of tools) {
		if (tool.name === "web_search" ? !primary && !backup : !reader) continue;
		actions.set(tool.name, {
			description: tool.description,
			parameters: tool.parameters,
			async execute(input, signal) {
				signal?.throwIfAborted();
				const result = await tool.execute(tool.name, input, signal, undefined, {
					get modelRegistry() {
						return session.extensionRunner.getModelRegistry();
					},
				});
				return result.content.map((block) => (block.type === "text" ? block.text : "")).join("\n");
			},
		});
	}
	return actions;
}
