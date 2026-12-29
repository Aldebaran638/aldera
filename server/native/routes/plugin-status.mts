// Only authenticated same-origin callers can see the installed plugin inventory.
import { plugins } from "../../plugins/runtime.mts";
import type { AppResult, NativeRequestContext } from "../types.mts";

export async function handlePluginStatus(ctx: NativeRequestContext): Promise<AppResult | undefined> {
	if (ctx.url.pathname !== "/api/apps/plugins") return undefined;
	if (ctx.mode !== "authenticated") return { code: 401, body: { error: "需要鉴权" } };
	try {
		return { code: 200, body: { plugins: plugins.status() }, headers: { "Cache-Control": "no-store" } };
	} catch {
		return { code: 503, body: { error: "插件记录不可用" } };
	}
}
