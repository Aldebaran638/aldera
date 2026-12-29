// Only authenticated same-origin callers can see the installed plugin inventory.
import { plugins } from "../../plugins/runtime.mts";
import type { AppResult, NativeRequestContext } from "../types.mts";

export async function handlePluginStatus(ctx: NativeRequestContext): Promise<AppResult | undefined> {
	const page = /^\/api\/apps\/plugins\/([a-z0-9-]+)\/pages\/([a-z0-9-]+)$/.exec(ctx.url.pathname);
	if (!page && ctx.url.pathname !== "/api/apps/plugins") return undefined;
	if (ctx.mode !== "authenticated") return { code: 401, body: { error: "需要鉴权" } };
	try {
		if (page) {
			const body = plugins.openPage(page[1], page[2]);
			if (!body) return { code: 403, body: { error: "插件页面不可用" } };
			return { code: 200, body, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox" } };
		}
		return { code: 200, body: { plugins: plugins.status() }, headers: { "Cache-Control": "no-store" } };
	} catch {
		return { code: 503, body: { error: "插件记录不可用" } };
	}
}
