// Host-owned launch registry for official plugins whose gateways live beside the host repo. A phone tap never supplies an address, socket or token: the host probes the local service, starts it when needed, and reads its private credential file.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { Endpoint } from "./channel.mts";

export type BundledDeps = { home?: string; workspace?: string };
type Launch = { program: string; args: string[]; cwd: string; env: Record<string, string> };
type Spec = {
	endpoint: Endpoint;
	/** Private credential for the service. Undefined only before a self-provisioning gateway has created its token file. */
	credential(): string | undefined;
	launch?: () => Launch;
	logFile: string;
};

const tokenPattern = /^[A-Za-z0-9._~-]{16,512}$/;
const homeOf = (deps: BundledDeps) => deps.home ?? os.homedir();
const workspaceOf = (deps: BundledDeps) => deps.workspace ?? process.env.PI_MOBILE_WORKSPACE ?? path.join(import.meta.dirname, "..", "..");
const pi = (home: string, ...parts: string[]) => path.join(home, ".pi-mobile", ...parts);

function readToken(file: string): string | undefined {
	try {
		const token = fs.readFileSync(file, "utf8").trim();
		return tokenPattern.test(token) ? token : undefined;
	} catch { return undefined; }
}

function privateDir(dir: string) {
	fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
	const stat = fs.lstatSync(dir);
	if (!stat.isDirectory() || stat.uid !== process.getuid?.() || stat.mode & 0o077) throw new Error("Plugin：本机服务目录权限不安全");
}

function loadOrCreateToken(file: string, encoding: "hex" | "base64url"): string {
	const existing = readToken(file);
	if (existing) return existing;
	privateDir(path.dirname(file));
	const token = randomBytes(encoding === "hex" ? 32 : 32).toString(encoding);
	try { fs.writeFileSync(file, `${token}\n`, { flag: "wx", mode: 0o600 }); }
	catch { return readToken(file) ?? token; }
	return token;
}

function browserSpec(home: string, workspace: string): Spec {
	const dir = pi(home, "browser-gateway");
	const tokenFile = path.join(dir, "token");
	return {
		endpoint: { transport: "http", origin: "http://127.0.0.1:4787" },
		credential: () => readToken(tokenFile),
		launch: () => {
			const file = path.join(workspace, "apps/browser-gateway/src/index.ts");
			return { program: process.execPath, args: ["--experimental-transform-types", "--disable-warning=ExperimentalWarning", file],
				cwd: workspace, env: { HOST: "127.0.0.1", PORT: "4787", DATA_DIR: dir } };
		},
		logFile: path.join(dir, "bundled-gateway.log"),
	};
}

function searxngSpec(home: string, workspace: string): Spec {
	const dir = pi(home, "searxng");
	return {
		endpoint: { transport: "http", origin: "http://127.0.0.1:4793" },
		credential: () => loadOrCreateToken(path.join(dir, "token"), "hex"),
		launch: () => {
			if (!fs.existsSync(path.join(dir, "instances.json"))) throw new Error("请先由主机管理员部署 SearXNG 或连接已有适配服务");
			const cwd = path.join(workspace, "apps/search-gateway/searxng");
			return { program: process.execPath, args: [path.join(cwd, "gateway.mjs")], cwd, env: { HOME: home } };
		},
		logFile: path.join(dir, "bundled-gateway.log"),
	};
}

function searchSpec(home: string, workspace: string): Spec {
	const configFile = path.join(home, ".config", "search-gateway", "config.json");
	return {
		endpoint: { transport: "http", origin: "http://127.0.0.1:4785" },
		credential: () => {
			if (!fs.existsSync(configFile)) return undefined;
			try {
				const raw = JSON.parse(fs.readFileSync(configFile, "utf8")) as Record<string, unknown>;
				const token = typeof raw.token === "string" ? raw.token : "";
				if (!tokenPattern.test(token)) throw new Error("bad token");
				return token;
			} catch { throw new Error("Plugin：没有读到搜索服务的本机凭据，请先用手动连接填一次"); }
		},
		launch: () => {
			const file = path.join(workspace, "apps/search-gateway/src/server.ts");
			return { program: process.execPath, args: ["--disable-warning=ExperimentalWarning", file],
				cwd: path.join(workspace, "apps/search-gateway"), env: { HOME: home, SEARCH_GATEWAY_HOST: "127.0.0.1", SEARCH_GATEWAY_PORT: "4785" } };
		},
		logFile: path.join(home, ".config", "search-gateway", "bundled-gateway.log"),
	};
}

function cockpitSpec(home: string, workspace: string): Spec {
	const tokenFile = pi(home, "cockpit-gateway.token");
	return {
		endpoint: { transport: "http", origin: "http://127.0.0.1:4788" },
		credential: () => loadOrCreateToken(tokenFile, "hex"),
		launch: () => {
			const file = path.join(workspace, "apps/cockpit-gateway/gateway.mts");
			const env: Record<string, string> = {
				COCKPIT_GATEWAY_PORT: "4788", COCKPIT_WEB_PORT: "18474",
				COCKPIT_MOBILE_GRANT: path.join(home, ".cockpit-mobile", "mobile.grant"),
				COCKPIT_GATEWAY_TOKEN: loadOrCreateToken(tokenFile, "hex"),
			};
			const runtime = process.env.XDG_RUNTIME_DIR ? path.join(process.env.XDG_RUNTIME_DIR, "pi-cockpit") : "";
			if (runtime && fs.existsSync(runtime)) env.COCKPIT_WEB_STATE_DIR = runtime;
			return { program: process.execPath, args: [file], cwd: workspace, env };
		},
		logFile: pi(home, "cockpit-gateway.bundled.log"),
	};
}

function terminalSpec(home: string, workspace: string): Spec {
	const dir = pi(home, "terminal");
	const tokenFile = path.join(dir, "token");
	return {
		endpoint: { transport: "socket", socketPath: path.join(dir, "node.sock") },
		credential: () => { privateDir(dir); return loadOrCreateToken(tokenFile, "base64url"); },
		launch: () => {
			const file = path.join(workspace, "apps/terminal-gateway/src/node-agent.ts");
			return { program: process.execPath, args: [file], cwd: workspace,
				env: { TERMINAL_GATEWAY_SOCKET: path.join(dir, "node.sock"), TERMINAL_GATEWAY_TOKEN: loadOrCreateToken(tokenFile, "base64url") } };
		},
		logFile: path.join(dir, "bundled-gateway.log"),
	};
}

function containersSpec(home: string, workspace: string): Spec {
	const dir = pi(home, "containers");
	const tokenFile = path.join(dir, "token");
	const ownerFile = path.join(dir, "owner");
	const owner = () => {
		const existing = readToken(ownerFile);
		if (existing && /^[a-f0-9]{32}$/.test(existing)) return existing;
		privateDir(dir);
		const value = randomBytes(16).toString("hex");
		try { fs.writeFileSync(ownerFile, `${value}\n`, { flag: "wx", mode: 0o600 }); }
		catch { return readToken(ownerFile) ?? value; }
		return value;
	};
	return {
		endpoint: { transport: "socket", socketPath: path.join(dir, "node.sock") },
		credential: () => loadOrCreateToken(tokenFile, "hex"),
		launch: () => {
			const file = path.join(workspace, "apps/container-gateway/gateway.mts");
			return { program: process.execPath, args: [file], cwd: workspace,
				env: { CONTAINER_GATEWAY_SOCKET: path.join(dir, "node.sock"), CONTAINER_GATEWAY_TOKEN: loadOrCreateToken(tokenFile, "hex"), CONTAINER_GATEWAY_OWNER: owner() } };
		},
		logFile: path.join(dir, "bundled-gateway.log"),
	};
}

const specs: Record<string, (home: string, workspace: string) => Spec> = {
	browser: browserSpec, search: searchSpec, searxng: searxngSpec, cockpit: cockpitSpec, terminal: terminalSpec, containers: containersSpec,
};

/** Whether this host knows how to start the plugin's local gateway itself. Remote-only plugins keep the manual form. */
export function hasBundledService(id: string): boolean {
	return id in specs;
}

type Probe = "ready" | "unhealthy" | "down";

/** Any HTTP answer means a listener owns the endpoint; only a connection failure or timeout is "down". */
function probe(endpoint: Endpoint, token: string): Promise<Probe> {
	return new Promise(resolve => {
		const fail = () => resolve("down");
		const done = (ok: boolean) => { req.destroy(); resolve(ok ? "ready" : "unhealthy"); };
		const options: http.RequestOptions = endpoint.transport === "http"
			? { hostname: "127.0.0.1", port: Number(new URL(endpoint.origin).port), path: "/healthz", headers: { authorization: `Bearer ${token}` } }
			: { socketPath: endpoint.socketPath, path: "/healthz", headers: { authorization: `Bearer ${token}` } };
		const req = http.get(options, res => { res.resume(); done(res.statusCode === 200); });
		req.on("error", fail);
		req.setTimeout(1500, fail);
	});
}

/** Probe the local gateway; start the bundled one when it is not answering. Returns the endpoint and its private credential. */
export async function ensureBundledService(id: string, deps: BundledDeps = {}): Promise<{ endpoint: Endpoint; token: string }> {
	const build = specs[id];
	if (!build) throw new Error("Plugin：没有本机捆绑服务，请手动连接");
	const spec = build(homeOf(deps), workspaceOf(deps));
	let token = spec.credential();
	if (token) {
		const status = await probe(spec.endpoint, token);
		if (status === "ready") return { endpoint: spec.endpoint, token };
		// A listener that answers but is not healthy is already the gateway; launching a second copy only hits EADDRINUSE.
		if (status === "unhealthy") throw new Error("Plugin：本机服务正在运行但没有通过健康检查，请查看服务日志或手动连接");
	}
	if (!spec.launch) throw new Error("Plugin：本机服务没有响应，请手动连接");
	const launch = spec.launch();
	const entry = launch.args[launch.args.length - 1];
	if (!entry || !fs.existsSync(entry)) throw new Error("Plugin：本机服务文件不存在，请手动连接");
	privateDir(path.dirname(spec.logFile));
	const log = fs.openSync(spec.logFile, "a");
	const child = spawn(launch.program, launch.args, {
		cwd: launch.cwd, env: { ...process.env, ...launch.env }, detached: true, stdio: ["ignore", log, log],
	});
	child.unref();
	fs.closeSync(log);
	const deadline = Date.now() + 10000;
	while (Date.now() < deadline) {
		token = spec.credential() ?? token;
		if (token && await probe(spec.endpoint, token) === "ready") return { endpoint: spec.endpoint, token };
		await new Promise(resolve => setTimeout(resolve, 250));
	}
	throw new Error("Plugin：本机服务启动后没有响应，请查看服务日志或手动连接");
}
