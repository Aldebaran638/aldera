// Coordinator for the shared /api/apps/tools endpoint; feature work lives in request-inspect, skills, and sources APIs.
import type { AppResult, NativeRequestContext } from "../types.mts";
import { readJson } from "../http.mts";
import { applyToolSelection } from "../../agent/tool-selection.mts";
import { listSessionTools } from "../../sessions/session-tools.mts";
import { clearRequestInspection, readRequestInspection, readUnifiedTrace } from "../../agent/request-inspect-api.mts";
import { mutateSessionSkills, readSessionSkillBody } from "../../skills/skill-session-api.mts";
import { readSessionSources } from "../../sources/session-sources-api.mts";

export async function handleSessionToolsRoute(ctx: NativeRequestContext): Promise<AppResult | undefined> {
	const { req, url, mode, lookup } = ctx;
	if (url.pathname !== "/api/apps/tools") return undefined;
	if (url.searchParams.get("view") === "trace") {
		if (mode !== "authenticated") return { code: 401, body: { error: "需要鉴权" } };
		if (req.method !== "GET") return { code: 405, body: { error: "轨迹只支持读取" } };
	}
	if (url.searchParams.get("view") === "requests") {
		if (mode !== "authenticated") return { code: 401, body: { error: "需要鉴权" } };
		if (req.method !== "GET" && req.method !== "POST") return { code: 405, body: { error: "请求检查只支持读取和清理" } };
	}
	const toolFile = url.searchParams.get("sessionFile") ?? "";
	const found = lookup?.(toolFile);
	if (!found) return { code: 409, body: { error: "会话未打开，先在手机上打开这个会话" } };
	const session = found.session;
	if (url.searchParams.get("view") === "requests" && req.method === "POST") return clearRequestInspection(session, toolFile, url);
	if (req.method === "GET") {
		if (url.searchParams.get("view") === "skill") return readSessionSkillBody(session, url);
		if (url.searchParams.get("view") === "requests") return readRequestInspection(session, toolFile, url);
		if (url.searchParams.get("view") === "trace") return readUnifiedTrace(session, found.trace, toolFile, url);
		return { code: 200, body: readSessionSources(session, found.trace) };
	}
	const body = await readJson(req);
	if (!body) return { code: 400, body: { error: "请求格式不对" } };
	const skillResult = mutateSessionSkills(session, body, found.trace);
	if (skillResult) return skillResult;
	const names = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
	const result = applyToolSelection(session, { enable: names(body.enable), disable: names(body.disable) });
	return { code: 200, body: { ...listSessionTools(session), events: (found.trace?.list() ?? []).slice(0, 40), selection: result } };
}
