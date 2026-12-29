// Broker the local Cockpit console without giving the frame either host credential.
import { randomBytes } from "node:crypto";
import { lstat, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import http from "node:http";
import { join } from "node:path";
import { cockpitSchema } from "../frontend/src/domain/apps.ts";
import {
	beginCockpitRefresh,
	finishCockpitRefresh,
	recordCockpitSnapshot,
} from "../apps/usage-hub/src/index.ts";

type Session = { port: number; grant: string; token: string; lease: string };
let session: Session | undefined;
let opening: Promise<Session> | undefined;
const expired = { code: 409, body: { error: "管理台登录已失效，请重新连接" } };
const denied = { code: 403, body: { error: "Cockpit 主机授权不可用" } };
const invalid = { code: 400, body: { error: "管理请求无效" } };
const root =
	/^\/api\/(?:overview|accounts|gateway|members|keys|usage|logs|oauth|settings|platforms|pools|models|instances|wakeup|maintenance|search|recycle-bin|sessions|network|preferences|backups)(?:\/[a-zA-Z0-9_~-][a-zA-Z0-9_.~-]*)*$/;

export async function cockpitConsole(
	port: number,
	grant: string,
	request: Record<string, unknown>,
	stateDir = process.env.COCKPIT_WEB_STATE_DIR ??
		join(
			process.env.XDG_RUNTIME_DIR ?? `/run/user/${process.getuid?.()}`,
			"pi-cockpit",
		),
) {
	try {
		if (request.kind === "open") {
			const snapshot = await local(port, "/api/mobile/snapshot", "GET", grant);
			if (snapshot.status !== 200) return denied;
			recordCockpitSnapshot(cockpitSchema.parse(JSON.parse(snapshot.text)));
			const index = await local(port, "/", "GET");
			const js = index.text.match(/src="(\/assets\/[\w-]+\.js)"/)?.[1];
			const css = index.text.match(/href="(\/assets\/[\w-]+\.css)"/)?.[1];
			if (!js || !css || !index.text.includes('name="pi-embed" content="1"'))
				return { code: 503, body: { error: "请更新 Cockpit 网页管理台" } };
			const [script, style] = await Promise.all([
				local(port, js, "GET"),
				local(port, css, "GET"),
			]);
			if (script.status !== 200 || style.status !== 200) throw new Error();
			// Reuse a live login on re-entry. Only an explicit open can replace a desktop pairing.
			const current = session;
			if (current && current.port === port && current.grant === grant) {
				const probe = await local(port, "/api/overview", "GET", current.token);
				if (probe.status === 401 && session === current) session = undefined;
				else if (probe.status !== 200 && probe.status !== 401)
					throw new Error();
			}
			if (!session || session.port !== port || session.grant !== grant) {
				opening ??= pair(port, grant, stateDir).finally(() => {
					opening = undefined;
				});
				const next = await opening;
				if (next.port !== port || next.grant !== grant) return denied;
				session = next;
			}
			return {
				code: 200,
				body: {
					lease: session.lease,
					script: Buffer.from(script.text).toString("base64"),
					style: Buffer.from(style.text).toString("base64"),
				},
			};
		}
		const current = session;
		if (
			!current ||
			current.port !== port ||
			current.grant !== grant ||
			current.lease !== request.lease
		)
			return expired;
		const { path, method, payload } = request;
		if (
			request.kind !== "api" ||
			typeof path !== "string" ||
			path.length > 8192 ||
			!/^\x2f[!-~]+$/.test(path) ||
			path.includes("#") ||
			path.includes("\\") ||
			!root.test(path.split("?")[0])
		)
			return invalid;
		if (
			method !== "GET" &&
			method !== "POST" &&
			method !== "PATCH" &&
			method !== "DELETE"
		)
			return invalid;
		if (
			payload !== undefined &&
			(typeof payload !== "string" || method === "GET")
		)
			return invalid;
		const quota =
			method === "POST"
				? path.match(
						/^\/api\/(?:accounts\/([^/?]+)\/quota|platforms\/codex\/accounts\/([^/?]+)\/refresh)(?:\?|$)/,
					)
				: null;
		const id =
			quota?.[1] ??
			quota?.[2] ??
			(method === "POST" &&
			path.split("?")[0] === "/api/platforms/codex/refresh"
				? "bulk:codex"
				: undefined);
		if (id) {
			const gate = beginCockpitRefresh(id);
			if (!gate.allowed) return { code: 429, body: { error: gate.message } };
		}
		let success = false;
		try {
			const response = await local(port, path, method, current.token, payload);
			if (response.status === 401) {
				if (session === current) session = undefined;
				return expired;
			}
			if (
				response.text.includes(current.token) ||
				response.text.includes(grant)
			)
				return denied;
			const body: unknown = response.text ? JSON.parse(response.text) : null;
			success = response.status >= 200 && response.status < 300;
			// Sample local state after changes, never refresh upstream quota on a timer.
			if (
				success &&
				method !== "GET" &&
				(id ||
					/^\/api\/(?:accounts|members|oauth|platforms\/codex)\//.test(path))
			) {
				void local(port, "/api/mobile/snapshot", "GET", grant)
					.then((snapshot) => {
						if (snapshot.status === 200 && session === current)
							recordCockpitSnapshot(
								cockpitSchema.parse(JSON.parse(snapshot.text)),
							);
					})
					.catch(() => {
						/* Observation must not change the result of a write. */
					});
			}
			return { code: 200, body: { status: response.status, body } };
		} finally {
			if (id) finishCockpitRefresh(id, success ? "ok" : "failed");
		}
	} catch {
		return {
			code: 503,
			body: { error: "Cockpit 暂不可用，请检查服务和配对状态" },
		};
	}
}

// Same one-use file protocol as Cockpit web/login. Never overwrite a pending manual code.
async function pair(
	port: number,
	grant: string,
	dir: string,
): Promise<Session> {
	await mkdir(dir, { recursive: true, mode: 0o700 });
	const info = await lstat(dir);
	if (
		!info.isDirectory() ||
		info.uid !== process.getuid?.() ||
		(info.mode & 0o077) !== 0
	)
		throw new Error();
	const file = join(dir, "code");
	const code = randomBytes(16).toString("hex");
	const pending = await lstat(file).catch(() => undefined);
	if (pending?.isFile() && Date.now() - pending.mtimeMs > 120000)
		await unlink(file);
	await writeFile(file, code, { mode: 0o600, flag: "wx" });
	try {
		const result = await local(
			port,
			"/api/pair",
			"POST",
			undefined,
			JSON.stringify({ code }),
		);
		const token: unknown = JSON.parse(result.text).token;
		if (
			result.status !== 200 ||
			typeof token !== "string" ||
			!/^[a-f0-9]{64}$/.test(token)
		)
			throw new Error();
		return { port, grant, token, lease: randomBytes(16).toString("hex") };
	} finally {
		if ((await readFile(file, "utf8").catch(() => null)) === code)
			await unlink(file).catch(() => {});
	}
}

// No redirect, environment proxy, client headers, arbitrary host or unbounded response.
function local(
	port: number,
	path: string,
	method: string,
	token?: string,
	payload?: string,
) {
	return new Promise<{ status: number; text: string }>((resolve, reject) => {
		http
			.request(
				{
					host: "127.0.0.1",
					port,
					agent: false,
					path,
					method,
					signal: AbortSignal.timeout(55000),
					headers: {
						"Content-Type": "application/json",
						...(token ? { Authorization: `Bearer ${token}` } : {}),
					},
				},
				(res) => {
					const chunks: Buffer[] = [];
					let size = 0;
					res
						.on("error", reject)
						.on("data", (chunk: Buffer) => {
							size += chunk.length;
							if (size > 8 * 1024 * 1024)
								res.destroy(new Error("Response too large"));
							else chunks.push(chunk);
						})
						.on("end", () =>
							resolve({
								status: res.statusCode ?? 502,
								text: Buffer.concat(chunks).toString(),
							}),
						);
				},
			)
			.on("error", reject)
			.end(payload);
	});
}
