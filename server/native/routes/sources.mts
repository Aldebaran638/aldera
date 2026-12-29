// Source overview routes: prompt-source catalog and layered setting persistence.
import { homedir } from "node:os";
import { join } from "node:path";
import type { AppResult, NativeRequestContext } from "../types.mts";
import { readJson } from "../http.mts";
import { promptStatus, writePromptSetting } from "../../prompts/prompt-api.mts";

export async function handleSourcesRoute(ctx: NativeRequestContext): Promise<AppResult | undefined> {
	const { req, url } = ctx;
	if (url.pathname !== "/api/apps/prompts") return undefined;
	const agentDir = process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent");
	const cwd = url.searchParams.get("cwd") ?? process.cwd();
	if (req.method === "POST") {
		const body = await readJson(req);
		if (!body) return { code: 400, body: { error: "请求格式不对" } };
		return await writePromptSetting(body, cwd, agentDir);
	}
	return { code: 200, body: promptStatus(cwd, agentDir) };
}
