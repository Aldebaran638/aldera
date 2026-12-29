// Provider quota routes: cached snapshots, explicit refresh, and legacy OpenCode Go compatibility.
import type { AppResult, NativeRequestContext } from "../types.mts";
import { readJson } from "../http.mts";
import { readCachedOpenCodeSnapshot, readQuotaView, refreshCodex, refreshOpenCodeQuota } from "../../usage/channel-quota.mts";

export async function handleUsageQuotaRoute(ctx: NativeRequestContext): Promise<AppResult | undefined> {
	const { req, url, mode, apps } = ctx;
	if (url.pathname === "/api/apps/opencode-go") {
		if (mode !== "authenticated") return { code: 401, body: { error: "需要鉴权" } };
		if (!apps.includes("opencode-go")) return { code: 404, body: { error: "应用不可用" } };
		// Default read is the local observation cache: opening a page never calls the upstream quota API.
		return { code: 200, body: readCachedOpenCodeSnapshot() };
	}
	if (url.pathname === "/api/apps/quota") {
		if (mode !== "authenticated") return { code: 401, body: { error: "需要鉴权" } };
		if (!apps.includes("qwen")) return { code: 404, body: { error: "应用不可用" } };
		if (req.method !== "GET") return { code: 405, body: { error: "只支持读取" } };
		return { code: 200, body: readQuotaView() };
	}
	if (url.pathname === "/api/apps/quota/refresh") {
		if (mode !== "authenticated") return { code: 401, body: { error: "需要鉴权" } };
		if (!apps.includes("qwen")) return { code: 404, body: { error: "应用不可用" } };
		if (req.method !== "POST") return { code: 405, body: { error: "请求不支持" } };
		const body = await readJson(req, 10000);
		if (body?.channel === "openai-codex") {
			const result = await refreshCodex();
			return { code: 200, body: { quota: readQuotaView(), result } };
		}
		if (!body || body.channel !== "opencode-go") return { code: 400, body: { error: "不支持的渠道" } };
		const result = await refreshOpenCodeQuota();
		return { code: 200, body: { quota: readQuotaView(), result } };
	}
	return undefined;
}
