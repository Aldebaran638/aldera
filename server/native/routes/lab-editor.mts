// Lab editor routes: read/save configuration and validate it before execution.
import type { AppResult, NativeRequestContext } from "../types.mts";
import { readJson } from "../http.mts";
import { labSettings } from "../../lab/lab-config.mts";

export async function handleLabEditorRoutes(ctx: NativeRequestContext): Promise<AppResult | undefined> {
	const { req, url, mode } = ctx;
	if (url.pathname === "/api/apps/lab" || url.pathname === "/api/apps/lab/check") {
		if (mode !== "authenticated") return {code:401,body:{error:"需要鉴权"}};
		const check = url.pathname.endsWith("/check");
		if (!check && req.method === "GET") return labSettings({kind:"read"});
		if (req.method !== "POST") return {code:405,body:{error:"请求不支持"}};
		return labSettings({kind:check?"check":"save",body:await readJson(req, 320000)});
	}

	return undefined;
}
