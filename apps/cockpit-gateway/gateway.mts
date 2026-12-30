// Broker the local Cockpit console without giving the frame either host credential.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { open, lstat, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import http from "node:http";
import { dirname, join } from "node:path";
import { constants } from "node:fs";
import { homedir } from "node:os";

// The adapter and Cockpit share a private grant; Mobile only holds the adapter token.
export function gateway(port: number, file: string, token: string) {
	if (!/^[a-zA-Z0-9._~-]{16,512}$/.test(token) || token.startsWith("pm1_")) throw new Error("Invalid gateway token");
	const auth = Buffer.from(`Bearer ${token}`);
	return http.createServer(async (req, res) => {
		res.setHeader("Cache-Control", "no-store");
		res.setHeader("Content-Type", "application/json");
		const supplied = Buffer.from(req.headers.authorization ?? "");
		if (req.headers.origin || supplied.length !== auth.length || !timingSafeEqual(supplied, auth))
			return res.writeHead(401).end();
		if (req.method === "GET" && req.url === "/healthz") return res.end("{}");
		if (req.method !== "POST" || req.url !== "/invoke") return res.writeHead(404).end();
		try {
			let text = "";
			req.setEncoding("utf8");
			for await (const chunk of req) {
				text += chunk;
				if (text.length > 4194304) return res.writeHead(413).end();
			}
			const { op, input, generation } = JSON.parse(text);
			if (typeof generation !== "string" || !input || typeof input !== "object") return res.end(JSON.stringify(invalid));
			const grant = await readGrant(file).catch(() => undefined);
			if (!grant) {
				session = undefined;
				return res.end(JSON.stringify(denied));
			}
			const result =
				op === "console" ? await cockpitConsole(port, grant, input, generation, token) : await mobile(port, grant, op, input, token);
			const output = JSON.stringify(result);
			res.end(
				output.includes(grant) || output.includes(token) || (session && output.includes(session.token))
					? JSON.stringify(denied)
					: output,
			);
		} catch {
			res.end(JSON.stringify({ code: 503, body: { error: "Cockpit 暂时不可用" } }));
		}
	});
}

async function mobile(port: number, grant: string, op: string, input: Record<string, unknown>, token: string) {
	if (!["quota", "snapshot", "login", "change"].includes(op)) return invalid;
	const write = op === "change" || op === "login";
	const response = await local(
		port,
		`/api/mobile/${write ? op : "snapshot"}`,
		write ? "POST" : "GET",
		grant,
		write ? JSON.stringify(input) : undefined,
	);
	if ([401, 403].includes(response.status)) return denied;
	if (response.status === 409) return { code: 409, body: { error: "操作冲突或未完成" } };
	if (op === "change" && response.status === 204) return { code: 200, body: { ok: true } };
	if (response.status !== 200 || op === "change") throw new Error();
	const body = JSON.parse(response.text);
	if (op === "login") {
		const { kind, flow, authUrl, expiresIn, accountId } = body;
		return { code: 200, body: { kind, flow, authUrl, expiresIn, accountId } };
	}
	const accounts = body.accounts.map((row: Record<string, unknown>) => {
		const { id, email, plan, membership, requiresReauth, hourlyPercent, weeklyPercent, quotaFailed } = row;
		if (typeof id !== "string") throw new Error();
		const identity = op === "quota" ? { id: createHmac("sha256", token).update(id).digest("hex"), email: "" } : { id, email };
		return { ...identity, plan, membership, requiresReauth, hourlyPercent, weeklyPercent, quotaFailed };
	});
	return { code: 200, body: { running: body.running, accounts } };
}

if (import.meta.main) {
	gateway(
		Number(process.env.COCKPIT_WEB_PORT ?? 18474),
		process.env.COCKPIT_MOBILE_GRANT ?? join(homedir(), ".cockpit-mobile", "mobile.grant"),
		process.env.COCKPIT_GATEWAY_TOKEN ?? "",
	).listen(Number(process.env.COCKPIT_GATEWAY_PORT ?? 4787), "127.0.0.1");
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

type Session = { port: number; grant: string; token: string; lease: string };
function lease(current: Session, generation: string) {
	return createHmac("sha256", current.lease).update(generation).digest("hex");
}
let session: Session | undefined;
let opening: Promise<Session> | undefined;
const expired = { code: 409, body: { error: "管理台登录已失效，请重新连接" } };
const denied = { code: 403, body: { error: "Cockpit 主机授权不可用" } };
const invalid = { code: 400, body: { error: "管理请求无效" } };
const root =
	/^\/api\/(?:overview|accounts|gateway|members|keys|usage|logs|oauth|settings|platforms|pools|models|instances|wakeup|maintenance|search|recycle-bin|sessions|network|preferences|backups)(?:\/[a-zA-Z0-9_~-][a-zA-Z0-9_.~-]*)*$/;

async function cockpitConsole(
	port: number,
	grant: string,
	request: Record<string, unknown>,
	generation: string,
	adapterToken: string,
	stateDir = process.env.COCKPIT_WEB_STATE_DIR ??
		join(process.env.XDG_RUNTIME_DIR ?? `/run/user/${process.getuid?.()}`, "pi-cockpit"),
) {
	if (request.kind === "open") {
		const snapshot = await local(port, "/api/mobile/snapshot", "GET", grant);
		if (snapshot.status !== 200) return denied;
		const index = await local(port, "/", "GET");
		const js = index.text.match(/src="(\/assets\/[\w-]+\.js)"/)?.[1];
		const css = index.text.match(/href="(\/assets\/[\w-]+\.css)"/)?.[1];
		if (!js || !css || !index.text.includes('name="pi-embed" content="1"'))
			return { code: 503, body: { error: "请更新 Cockpit 网页管理台" } };
		const [script, style] = await Promise.all([local(port, js, "GET"), local(port, css, "GET")]);
		if (
			script.status !== 200 ||
			style.status !== 200 ||
			[script, style].some((asset) => asset.text.includes(grant) || asset.text.includes(adapterToken) || (session && asset.text.includes(session.token)))
		)
			throw new Error();
		// Reuse a live login on re-entry. Only an explicit open can replace a desktop pairing.
		const current = session;
		if (current && current.port === port && current.grant === grant) {
			const probe = await local(port, "/api/overview", "GET", current.token);
			if (probe.status === 401 && session === current) session = undefined;
			else if (probe.status !== 200 && probe.status !== 401) throw new Error();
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
				lease: lease(session, generation),
				script: Buffer.from(script.text).toString("base64"),
				style: Buffer.from(style.text).toString("base64"),
			},
		};
	}
	const current = session;
	if (!current || current.port !== port || current.grant !== grant || lease(current, generation) !== request.lease)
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
	if (method !== "GET" && method !== "POST" && method !== "PATCH" && method !== "DELETE") return invalid;
	if (payload !== undefined && (typeof payload !== "string" || method === "GET")) return invalid;
	const response = await local(port, path, method, current.token, payload);
	if (response.status === 401 || response.status === 403) {
		if (session === current) session = undefined;
		return expired;
	}
	const body: unknown = response.text ? JSON.parse(response.text) : null;
	const text = JSON.stringify(body);
	if (text.includes(current.token) || /"(?:refresh_?token|access_?token|id_?token|authorization)"\s*:\s*"[^"]+"/i.test(text)) return denied;
	return { code: 200, body: { status: response.status, body } };
}

// Same one-use file protocol as Cockpit web/login. Never overwrite a pending manual code.
async function pair(port: number, grant: string, dir: string): Promise<Session> {
	await mkdir(dir, { recursive: true, mode: 0o700 });
	const info = await lstat(dir);
	if (!info.isDirectory() || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0) throw new Error();
	const file = join(dir, "code");
	const code = randomBytes(16).toString("hex");
	const pending = await lstat(file).catch(() => undefined);
	if (pending?.isFile() && Date.now() - pending.mtimeMs > 120000) await unlink(file);
	await writeFile(file, code, { mode: 0o600, flag: "wx" });
	try {
		const result = await local(port, "/api/pair", "POST", undefined, JSON.stringify({ code }));
		const token: unknown = JSON.parse(result.text).token;
		if (result.status !== 200 || typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) throw new Error();
		return { port, grant, token, lease: randomBytes(16).toString("hex") };
	} finally {
		if ((await readFile(file, "utf8").catch(() => null)) === code) await unlink(file).catch(() => {});
	}
}

// No redirect, environment proxy, client headers, arbitrary host or unbounded response.
async function local(port: number, path: string, method: string, token?: string, payload?: string) {
	const response = await new Promise<http.IncomingMessage>((resolve, reject) => {
		http
			.request(
				{
					host: "127.0.0.1",
					port,
					agent: false,
					path,
					method,
					signal: AbortSignal.timeout(55000),
					headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
				},
				resolve,
			)
			.on("error", reject)
			.end(payload);
	});
	const chunks: Buffer[] = [];
	let size = 0;
	for await (const chunk of response) {
		size += chunk.length;
		if (size > 8 * 1024 * 1024) throw new Error("Response too large");
		chunks.push(chunk);
	}
	return { status: response.statusCode ?? 502, text: Buffer.concat(chunks).toString() };
}
