// Web reading preference route, separated from the web search/fetch tool implementation.
import type { AppResult, NativeRequestContext } from "../types.mts";
import { readJson } from "../http.mts";
import { saveReadingSettings } from "../../agent/web-reading.mts";

export async function handleWebReadingRoute(ctx: NativeRequestContext): Promise<AppResult | undefined> {
	const { req, url, mode } = ctx;
	if (url.pathname === "/api/apps/web-reading") {
		if (mode !== "authenticated") return {code:401,body:{error:"需要鉴权"}};
		if (req.method === "GET") return {code:200,body:await loadReadingSettings()};
		if (req.method === "POST") return saveReadingSettings(await readJson(req));
		return {code:405,body:{error:"请求不支持"}};
	}

	return undefined;
}
