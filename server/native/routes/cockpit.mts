// Only authenticated management requests cross the plugin channel. No host grant or pairing files here.
import { createHmac } from "node:crypto";
import type { AppResult, NativeRequestContext } from "../types.mts";
import { readJson } from "../http.mts";
import { plugins } from "../../plugins/runtime.mts";
import { changeSchema, cockpitSchema, loginRequest, loginResult } from "../../../frontend/src/domain/apps.ts";
import { beginCockpitRefresh, finishCockpitRefresh } from "../../usage/channel-quota.mts";

export async function handleCockpitConsole({ req, url, mode }: NativeRequestContext): Promise<AppResult | undefined> {
	const match = /^\/api\/apps\/cockpit(?:\/(console|login|change))?$/.exec(url.pathname);
	if (!match) return;
	const op = match[1] ?? "snapshot";
	if (mode !== "authenticated" || !req.headers.authorization?.startsWith("Bearer "))
		return { code: 403, body: { error: "需要 Pi 登录" } };
	const connection = plugins.connection("cockpit");
	if (!connection || !plugins.openPage("cockpit", "manage")) return { code: 403, body: { error: "应用不可用" } };
	if (
		url.search ||
		(op === "snapshot" ? req.method !== "GET" : req.method !== "POST" || req.headers["content-type"] !== "application/json")
	)
		return { code: 400, body: { error: "请求不支持" } };
	const body =
		op === "snapshot" ? {} : await readJson(req, op === "console" ? 3 * 1024 * 1024 : op === "login" ? 9216 : 1024);
	const input =
		op === "login" ? loginRequest.safeParse(body).data : op === "change" ? changeSchema.safeParse(body).data : body;
	if (!input) return { code: 400, body: { error: "操作无效" } };
	const account = refreshId(op, input);
	const id = account && createHmac("sha256", connection.token).update(account).digest("hex");
	if (id) {
		const gate = beginCockpitRefresh(id);
		if (!gate.allowed) return { code: 429, body: { error: gate.message } };
	}
	let success = false;
	try {
		const result = await plugins.cockpit(op, input);
		if (result.code !== 200) return result;
		if (op === "snapshot") result.body = cockpitSchema.parse(result.body);
		if (op === "login") result.body = loginResult.parse(result.body);
		const status = op === "console" ? result.body.status : result.code;
		success = status >= 200 && status < 300;
		return result;
	} catch {
		return { code: 503, body: { error: "Cockpit 暂时不可用" } };
	} finally {
		if (id) finishCockpitRefresh(id, success ? "ok" : "failed");
	}
}

function refreshId(op: string, input: Record<string, unknown>) {
	if (op === "change" && input.action === "refresh" && typeof input.id === "string") return input.id;
	const { method, path } = input;
	if (op !== "console" || typeof path !== "string") return;
	const quota =
		method === "POST"
			? path.match(/^\/api\/(?:accounts\/([^/?]+)\/quota|platforms\/codex\/accounts\/([^/?]+)\/refresh)(?:\?|$)/)
			: null;
	return (
		quota?.[1] ??
		quota?.[2] ??
		(method === "POST" && path.split("?")[0] === "/api/platforms/codex/refresh" ? "bulk:codex" : undefined)
	);
}
