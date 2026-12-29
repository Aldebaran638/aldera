// Cockpit console bridge, legacy optional-app routes, and private grant helpers.
import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import http from "node:http";
import { dirname } from "node:path";
import type { AppResult, NativeRequestContext } from "../types.mts";
import { readJson } from "../http.mts";
import { cockpitConsole } from "../../cockpit-console.mts";
import { changeSchema, cockpitSchema, loginRequest, loginResult } from "../../../frontend/src/domain/apps.ts";
import {
	beginCockpitRefresh, finishCockpitRefresh, recordCockpitSnapshot,
} from "../../../apps/usage-hub/src/index.ts";

export function cockpitRequestRole(req: http.IncomingMessage, url: URL) {
	const login = req.method === "POST" && url.pathname === "/api/apps/cockpit/login";
	const write = login || req.method === "POST" && url.pathname === "/api/apps/cockpit/change";
	return { login, write };
}

export async function handleCockpitConsole(ctx: NativeRequestContext): Promise<AppResult | undefined> {
	const { req, url, mode, grantPath, port } = ctx;
	if (url.pathname === "/api/apps/cockpit/console") {
		if (mode !== "authenticated" || !req.headers.authorization?.startsWith("Bearer ") || url.search) return {code:403,body:{error:"需要 Pi 登录"}};
		if (req.method !== "POST" || req.headers["content-type"] !== "application/json") return {code:400,body:{error:"请求不支持"}};
		const grant = await readGrant(grantPath).catch(() => undefined);
		if (!grant) return {code:403,body:{error:"Cockpit 主机授权不可用"}};
		const body = await readJson(req, 3 * 1024 * 1024);
		if (!body) return {code:400,body:{error:"请求格式不对"}};
		return cockpitConsole(port, grant, body);
	}

	return undefined;
}

export async function handleCockpitLegacy(ctx: NativeRequestContext): Promise<AppResult | undefined> {
	const { req, url, mode, grantPath, port, apps } = ctx;
	const login = req.method === "POST" && url.pathname === "/api/apps/cockpit/login";
	const write = login || req.method === "POST" && url.pathname === "/api/apps/cockpit/change";
	if ((!write && url.pathname !== "/api/apps/cockpit") || !apps.includes("cockpit") || !grantPath) {
		return { code: 404, body: { error: "应用不可用" } };
	}
	const denied = { code: 403, body: { error: "Cockpit 主机授权不可用" } };
	const grant = await readGrant(grantPath).catch(() => undefined);
	if (!grant) return denied;
	let refreshAccount: string | undefined;
	let refreshHandled = false;
	try {
		const payload = write ? await readOperation(req, login ? "login" : "change").catch(() => undefined) : undefined;
		if (write && !payload) return { code: 400, body: { error: "操作无效" } };
		if (write && !login) {
			const parsed = JSON.parse(payload!) as { id?: string; action?: string };
			if (parsed.action === "refresh" && typeof parsed.id === "string") {
				const gate = beginCockpitRefresh(parsed.id);
				if (!gate.allowed) return { code: 429, body: { error: gate.message } };
				refreshAccount = parsed.id;
			}
		}
		const response = await send(port, grant, login ? "login" : write ? "change" : "snapshot", payload);
		if (response.statusCode === 401 || response.statusCode === 403) {
			if (refreshAccount && !refreshHandled) { finishCockpitRefresh(refreshAccount, "failed"); refreshHandled = true; }
			return denied;
		}
		if (!login && write && response.statusCode === 204) {
			if (refreshAccount) { finishCockpitRefresh(refreshAccount, "ok"); refreshHandled = true; }
			return { code: 200, body: { ok: true } };
		}
		if (response.statusCode === 409) return { code: 409, body: { error: "操作冲突或未完成" } };
		if ((write && !login) || response.statusCode !== 200) throw new Error();
		let size = 0;
		const chunks: Buffer[] = [];
		for await (const chunk of response) {
			size += chunk.length;
			if (size > 2 ** 20) throw new Error();
			chunks.push(chunk);
		}
		const body = (login ? loginResult : cockpitSchema).parse(JSON.parse(Buffer.concat(chunks).toString()));
		if (JSON.stringify(body).includes(grant)) throw new Error();
		if (!write && !login) recordCockpitSnapshot(body);
		return { code: 200, body };
	} catch {
		if (refreshAccount && !refreshHandled) finishCockpitRefresh(refreshAccount, "failed");
		return { code: 503, body: { error: "Cockpit 暂时不可用" } };
	}

	return undefined;
}

async function readGrant(path: string) {
	const uid = process.geteuid?.();
	const dir = await lstat(dirname(path));
	if (!dir.isDirectory() || dir.uid !== uid || (dir.mode & 0o7777) !== 0o700) return;
	const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	try {
		const info = await file.stat();
		if (!info.isFile() || info.uid !== uid || (info.mode & 0o7777) !== 0o600 || info.size !== 68) return;
		const grant = await file.readFile("utf8");
		if (/^pm1_[0-9a-f]{64}$/.test(grant)) return grant;
	} finally {
		await file.close();
	}
}

async function readOperation(req: http.IncomingMessage, operation: "login" | "change") {
	if (!req.headers["authorization"]?.startsWith("Bearer ") || req.headers["content-type"] !== "application/json") return;
	let text = "";
	req.setEncoding("utf8");
	for await (const chunk of req) {
		text += chunk;
		if (text.length > (operation === "login" ? 9216 : 1024)) return;
	}
	return JSON.stringify((operation === "login" ? loginRequest : changeSchema).parse(JSON.parse(text)));
}

// No redirect, environment proxy or caller-controlled destination.
function send(port: number, grant: string, operation: "login" | "change" | "snapshot", payload?: string) {
	return new Promise<http.IncomingMessage>((resolve, reject) => {
		http.request({ host: "127.0.0.1", port, agent: false,
			method: payload ? "POST" : "GET", path: `/api/mobile/${operation}`,
			headers: { "Content-Type": "application/json", Authorization: `Bearer ${grant}` }, signal: AbortSignal.timeout(payload ? 18000 : 8000) }, response => {
			if (response.statusCode !== 200) response.destroy();
			resolve(response);
		}).on("error", reject).end(payload);
	});
}
