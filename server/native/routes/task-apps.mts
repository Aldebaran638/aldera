// Task and chat application ticket, version, revert, and sandbox-served HTML routes.
import fs from "node:fs";
import * as pathMod from "node:path";
import type { AppResult, NativeRequestContext } from "../types.mts";
import { readJson } from "../http.mts";
import { consumeAppTicket, issueAppTicket } from "../../tasks/task-app-ticket.mts";
import { listAppVersions, readAppMeta, revertTaskApp } from "../../tasks/task-app.mts";

export async function handleTaskAppsRoute(ctx: NativeRequestContext): Promise<AppResult | undefined> {
	const { req, url, mode, lookup } = ctx;
	/** The task the caller asked about, together with its directory; shared by both version routes. */
	const taskTarget = (sessionFile: unknown, taskId: unknown): { cwd: string; taskId: string } | { error: string } => {
		const found = lookup?.(typeof sessionFile === "string" ? sessionFile : "");
		if (!found) return { error: "会话未打开，先在手机上打开这个会话" };
		const cwd = found.session.sessionManager.getHeader()?.cwd ?? "";
		if (!cwd || typeof taskId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(taskId)) return { error: "任务号不合法" };
		return { cwd, taskId };
	};
	if (url.pathname === "/api/apps/task-app/versions") {
		const target = taskTarget(url.searchParams.get("sessionFile"), url.searchParams.get("taskId"));
		if ("error" in target) return { code: 400, body: { error: target.error } };
		return { code: 200, body: { current: readAppMeta(target.cwd, target.taskId), versions: listAppVersions(target.cwd, target.taskId) } };
	}
	if (url.pathname === "/api/apps/task-app/revert") {
		const body = await readJson(req);
		if (!body) return { code: 400, body: { error: "请求格式不对" } };
		const target = taskTarget(body.sessionFile, body.taskId);
		if ("error" in target) return { code: 400, body: { error: target.error } };
		const found = lookup?.(String(body.sessionFile ?? ""));
		try {
			const stored = revertTaskApp(target.cwd, target.taskId, typeof body.hash === "string" ? body.hash : "");
			// The task record must describe the version that is now current.
			found?.session && (found.session as unknown as { collab?: { checklist: { recordApp(session: unknown, taskId: string, app: { hash: string; at: string; size: number }): void } } }).collab?.checklist.recordApp(found.session, target.taskId, { hash: stored.hash, at: stored.at, size: stored.size });
			return { code: 200, body: { current: { hash: stored.hash, at: stored.at, size: stored.size }, versions: listAppVersions(target.cwd, target.taskId) } };
		} catch (error) {
			return { code: 400, body: { error: error instanceof Error ? error.message : String(error) } };
		}
	}
	if (url.pathname === "/api/apps/chat-app/ticket") {
		// A page the conversation made for itself: same one-time ticket, no token inside the frame.
		if (mode !== "authenticated") return { code: 401, body: { error: "需要鉴权" } };
		const body = await readJson(req);
		if (!body) return { code: 400, body: { error: "请求格式不对" } };
		const found = lookup?.(typeof body.sessionFile === "string" ? body.sessionFile : "");
		if (!found) return { code: 409, body: { error: "会话未打开，先在手机上打开这个会话" } };
		const cwd = found.session.sessionManager.getHeader()?.cwd ?? "";
		const appId = typeof body.appId === "string" ? body.appId : "";
		if (!cwd || !/^[A-Za-z0-9_-]{1,64}$/.test(appId)) return { code: 400, body: { error: "应用名不合法" } };
		const file = pathMod.join(cwd, ".pi", "apps", appId, "app.html");
		if (!fs.existsSync(file)) return { code: 404, body: { error: "这个应用还没有页面" } };
		return { code: 200, body: { ticket: issueAppTicket(file) } };
	}
	if (url.pathname === "/api/apps/chat-app") {
		const file = consumeAppTicket(url.searchParams.get("ticket") ?? "");
		if (!file) return { code: 404, body: { error: "这个链接已失效，请重新打开" } };
		return { code: 200, body: fs.readFileSync(file, "utf8"), type: "text/html; charset=utf-8",
			headers: { "Content-Security-Policy": "sandbox allow-scripts; default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'" } };
	}
	if (url.pathname === "/api/apps/task-app/ticket") {
		// The frame gets a one-time ticket instead of the API token; the page runs without it.
		if (mode !== "authenticated") return { code: 401, body: { error: "需要鉴权" } };
		const body = await readJson(req);
		if (!body) return { code: 400, body: { error: "请求格式不对" } };
		const found = lookup?.(typeof body.sessionFile === "string" ? body.sessionFile : "");
		if (!found) return { code: 409, body: { error: "会话未打开，先在手机上打开这个会话" } };
		const cwd = found.session.sessionManager.getHeader()?.cwd ?? "";
		const taskId = typeof body.taskId === "string" ? body.taskId : "";
		if (!cwd || !/^[A-Za-z0-9_-]{1,64}$/.test(taskId)) return { code: 400, body: { error: "任务号不合法" } };
		const file = pathMod.join(cwd, ".pi", "tasks", taskId, "app.html");
		if (!fs.existsSync(file)) return { code: 404, body: { error: "这个任务还没有应用" } };
		return { code: 200, body: { ticket: issueAppTicket(file), url: `/api/apps/task-app?ticket=` } };
	}
	if (url.pathname === "/api/apps/task-app") {
		const ticket = url.searchParams.get("ticket") ?? "";
		const file = consumeAppTicket(ticket);
		if (!file) return { code: 404, body: { error: "这个链接已失效，请重新打开" } };
		// Served as its own document, sandboxed: it may run scripts but gets an opaque origin and no network.
		return { code: 200, body: fs.readFileSync(file, "utf8"), type: "text/html; charset=utf-8",
			headers: { "Content-Security-Policy": "sandbox allow-scripts; default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'" } };
	}

	return undefined;
}
