// Local-only AI usage ledger access (records.jsonl and Pi session logs). Never calls provider quota endpoints.
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { aiUsageQuery, qwenUsage } from "@aldebaran638/usage-hub/ledger";

export const usageFilePath = () => process.env.PI_MOBILE_USAGE_FILE ?? join(homedir(), ".pi-mobile", "usage", "records.jsonl");
export const agentDir = () => process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent");

export function queryLocalUsage(raw: URLSearchParams) {
	return aiUsageQuery(usageFilePath(), {
		from: raw.get("from") ?? undefined,
		to: raw.get("to") ?? undefined,
		provider: raw.get("provider") ?? undefined,
		model: raw.get("model") ?? undefined,
		purpose: raw.get("purpose") ?? undefined,
		page: raw.get("page") ? Number(raw.get("page")) : undefined,
		pageSize: raw.get("pageSize") ? Number(raw.get("pageSize")) : undefined,
	});
}

/** Legacy Qwen-only local statistics route; kept for older clients until the compatibility window ends. */
export function queryLegacyQwenUsage() {
	return qwenUsage(agentDir());
}

// 后台补录: 同一时间只允许一个补录进程在跑, 重复触发直接返回 false。
let backfillRunning = false;
export function startBackfill(): boolean {
	if (backfillRunning) return false;
	backfillRunning = true;
	const tool = new URL("../../tools/ai-usage-backfill.mjs", import.meta.url).pathname;
	spawn(process.execPath, ["--experimental-strip-types", tool], { stdio: "ignore", detached: true }).unref().on("exit", () => { backfillRunning = false; });
	return true;
}
