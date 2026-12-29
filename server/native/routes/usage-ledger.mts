// Local ledger routes: AI usage query, background backfill, and legacy Qwen usage compatibility.
import type { AppResult, NativeRequestContext } from "../types.mts";
import { queryLegacyQwenUsage, queryLocalUsage, startBackfill } from "../../usage/local-ledger.mts";

export async function handleUsageLedgerRoute(ctx: NativeRequestContext): Promise<AppResult | undefined> {
	const { req, url, mode, apps } = ctx;
	if (url.pathname === "/api/apps/qwen") {
		if (!apps.includes("qwen")) return { code: 404, body: { error: "应用不可用" } };
		return { code: 200, body: queryLegacyQwenUsage() };
	}
	if (url.pathname === "/api/apps/aiusage/backfill") {
		if (!apps.includes("qwen")) return { code: 404, body: { error: "应用不可用" } };
		return { code: 202, body: { started: startBackfill() } };
	}
	if (url.pathname === "/api/apps/aiusage") {
		if (!apps.includes("qwen")) return { code: 404, body: { error: "应用不可用" } };
		return { code: 200, body: queryLocalUsage(url.searchParams) };
	}
	return undefined;
}
