// Local AI usage ledger and provider quota routes (legacy compatibility entries included).
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import type { AppResult, NativeRequestContext } from "../types.mts";
import { readJson } from "../http.mts";
import {
	aiUsageQuery, qwenUsage, readCachedOpenCodeSnapshot, readQuotaView,
	refreshCodex, refreshOpenCodeQuota,
} from "../../../apps/usage-hub/src/index.ts";

export async function handleUsageRoute(ctx: NativeRequestContext): Promise<AppResult | undefined> {
	const { req, url, mode, apps } = ctx;
	if (url.pathname === "/api/apps/qwen") {
		if (!apps.includes("qwen")) return { code: 404, body: { error: "应用不可用" } };
		const root = process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent");
		return { code: 200, body: qwenUsage(root) };
	}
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
		if(body?.channel==="openai-codex"){const result=await refreshCodex();return {code:200,body:{quota:readQuotaView(),result}}}
		if (!body || body.channel !== "opencode-go") return { code: 400, body: { error: "不支持的渠道" } };
		const result = await refreshOpenCodeQuota();
		return { code: 200, body: { quota: readQuotaView(), result } };
	}
	if (url.pathname === "/api/apps/aiusage/backfill") {
		if (!apps.includes("qwen")) return { code: 404, body: { error: "应用不可用" } };
		return { code: 202, body: { started: startBackfill() } };
	}
	if (url.pathname === "/api/apps/aiusage") {
		if (!apps.includes("qwen")) return { code: 404, body: { error: "应用不可用" } };
		const file = process.env.PI_MOBILE_USAGE_FILE ?? join(homedir(), ".pi-mobile", "usage", "records.jsonl");
		const raw = url.searchParams;
		return { code: 200, body: aiUsageQuery(file, {
			from: raw.get("from") ?? undefined,
			to: raw.get("to") ?? undefined,
			provider: raw.get("provider") ?? undefined,
			model: raw.get("model") ?? undefined,
			purpose: raw.get("purpose") ?? undefined,
			page: raw.get("page") ? Number(raw.get("page")) : undefined,
			pageSize: raw.get("pageSize") ? Number(raw.get("pageSize")) : undefined,
		}) };
	}

	return undefined;
}

// 后台补录: 同一时间只允许一个补录进程在跑, 重复触发直接返回 false。
let backfillRunning = false;
export function startBackfill(): boolean {
	if (backfillRunning) return false;
	backfillRunning = true;
	const tool = new URL("../../../tools/ai-usage-backfill.mjs", import.meta.url).pathname;
	spawn(process.execPath, ["--experimental-strip-types", tool], { stdio: "ignore", detached: true }).unref().on("exit", () => { backfillRunning = false; });
	return true;
}
