// Ideas attachment upload route.
import * as pathMod from "node:path";
import type { AppResult, NativeRequestContext } from "../types.mts";
import { readJson } from "../http.mts";
import { saveIdeaFile } from "../../ideas/ideas-store.mts";

export async function handleIdeasRoute(ctx: NativeRequestContext): Promise<AppResult | undefined> {
	const { req, url, mode, lookup } = ctx;
	if (url.pathname === "/api/apps/ideas/file") {
		// An idea's picture or file is written under that directory's own ideas folder, never elsewhere.
		if (mode !== "authenticated") return { code: 401, body: { error: "需要鉴权" } };
		const body = await readJson(req, 12 * 1024 * 1024);
		if (!body) return { code: 400, body: { error: "请求格式不对" } };
		const found = lookup?.(typeof body.sessionFile === "string" ? body.sessionFile : "");
		if (!found) return { code: 409, body: { error: "会话未打开，先在手机上打开这个会话" } };
		const cwd = found.session.sessionManager.getHeader()?.cwd ?? "";
		const asked = typeof body.cwd === "string" ? body.cwd : "";
		if (!cwd || pathMod.resolve(asked) !== pathMod.resolve(cwd)) return { code: 400, body: { error: "灵感目录与会话不匹配" } };
		if (typeof body.name !== "string" || typeof body.data !== "string") return { code: 400, body: { error: "缺附件内容" } };
		try {
			return { code: 200, body: saveIdeaFile(cwd, body.name, String(body.mime ?? ""), body.data) };
		} catch (error) {
			return { code: 400, body: { error: error instanceof Error ? error.message : String(error) } };
		}
	}

	return undefined;
}
