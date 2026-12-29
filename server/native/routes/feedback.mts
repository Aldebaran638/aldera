// Tool feedback management routes.
import type { AppResult, NativeRequestContext } from "../types.mts";
import { readJson } from "../http.mts";
import { deleteToolFeedback, readToolFeedback, setToolFeedbackEnabled, setToolFeedbackStatus } from "../../feedback/tool-feedback-store.mts";

export async function handleFeedbackRoute(ctx: NativeRequestContext): Promise<AppResult | undefined> {
	const { req, url, mode, apps, onFeedbackToggle } = ctx;
	if (url.pathname === "/api/apps/feedback") {
		// 全局工具反馈：读取与手机上的处理动作（采纳/忽略/重开/删除）加开关；模型写入走 tool_use，不在这里。
		if (mode !== "authenticated") return { code: 401, body: { error: "需要鉴权" } };
		if (!apps.includes("feedback")) return { code: 404, body: { error: "应用不可用" } };
		if (req.method === "GET") {
			try {
				return { code: 200, body: readToolFeedback() };
			} catch (error) {
				return { code: 500, body: { error: error instanceof Error ? error.message : String(error) } };
			}
		}
		const body = await readJson(req);
		if (!body) return { code: 400, body: { error: "请求格式不对" } };
		const revision = typeof body.revision === "string" ? body.revision : undefined;
		try {
			if (typeof body.enabled === "boolean") {
				const next = setToolFeedbackEnabled(body.enabled);
				// 开关变了要让已打开的会话立即重建 tool_use（描述里出现或撤下 feedback.submit）。
				onFeedbackToggle?.(next.enabled);
			}
			else if (body.action === "accept" || body.action === "ignore") setToolFeedbackStatus(String(body.id ?? ""), body.action === "accept" ? "accepted" : "ignored", revision);
			else if (body.action === "reopen") setToolFeedbackStatus(String(body.id ?? ""), "open", revision);
			else if (body.action === "delete") deleteToolFeedback(String(body.id ?? ""), revision);
			else return { code: 400, body: { error: "不支持的反馈操作" } };
			return { code: 200, body: readToolFeedback() };
		} catch (error) {
			return { code: 400, body: { error: error instanceof Error ? error.message : String(error) } };
		}
	}

	return undefined;
}
