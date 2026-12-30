// Plugin management and sandboxed page routes. Only authenticated same-origin callers reach them.
import type { Endpoint } from "../../plugins/channel.mts";
import { localBundle } from "../../plugins/local-bundle.mts";
import { catalog, catalogBundle } from "../../plugins/official-catalog.mts";
import { localCatalog, localPackage } from "../../plugins/local-catalog.mts";
import { plugins } from "../../plugins/runtime.mts";
import { readJson } from "../http.mts";
import type { AppResult, NativeRequestContext } from "../types.mts";

const ADMIN = "需要鉴权";
function safeError(error: unknown): string {
	const message = error instanceof Error ? error.message : "";
	return /^(?:Invalid|Unsafe|Missing|Malformed|Plugin|Page|Not a|Third-party|Disconnect|Ambiguous|Untrusted|Circular|Unavailable|Duplicate|No |Node |Expected|Readonly)/.test(message)
		? message : "插件操作失败，请检查服务状态或日志";
}
function endpointFrom(body: Record<string, unknown>): Endpoint {
	const transport = body.transport;
	if (transport === "http") {
		if (typeof body.origin !== "string" || body.origin.length > 2048) throw new Error("Invalid plugin endpoint");
		let url: URL;
		try { url = new URL(body.origin); } catch { throw new Error("Invalid plugin endpoint"); }
		if (url.origin !== body.origin || url.username || url.password || !(url.protocol === "https:" || (url.protocol === "http:" && url.hostname === "127.0.0.1"))) {
			throw new Error("Invalid plugin endpoint");
		}
		return { transport: "http", origin: url.origin };
	}
	if (transport === "socket") {
		if (typeof body.socketPath !== "string" || !/^\/[A-Za-z0-9._/-]+$/.test(body.socketPath) || body.socketPath.length > 512) {
			throw new Error("Invalid plugin endpoint");
		}
		return { transport: "socket", socketPath: body.socketPath };
	}
	throw new Error("Invalid plugin endpoint");
}

export async function handlePluginsRoute(ctx: NativeRequestContext): Promise<AppResult | undefined> {
	const { req, url, mode } = ctx;
	if (url.pathname === "/api/apps/plugins/containers/manage") {
		if (mode !== "authenticated" || !req.headers.authorization?.startsWith("Bearer ")) return { code: 403, body: { error: ADMIN } };
		if (req.method !== "POST" || req.headers["content-type"] !== "application/json") return { code: 405, body: { error: "请求不支持" } };
		const { lease, op, name, id, confirmed } = await readJson(req, 1024) ?? {};
		if (typeof lease !== "string" || (op !== "list" && op !== "create" && op !== "start" && op !== "stop") ||
			(op !== "list" && (typeof name !== "string" || !/^[a-z][a-z0-9-]{2,40}$/.test(name))) ||
			((op === "start" || op === "stop") && (typeof id !== "string" || !/^[a-f0-9]{64}$/.test(id))) || (op === "stop" && confirmed !== true)) {
			return { code: 400, body: { error: "请核对容器和操作" } };
		}
		try {
			const body = await plugins.manageContainers(lease, JSON.stringify({ op, name, id }));
			return { code: 200, body };
		} catch { return { code: 503, body: { error: "无法确认容器状态，请刷新核对，不要重复操作" } }; }
	}
	const page = /^\/api\/apps\/plugins\/([a-z0-9-]+)\/pages\/([a-z0-9-]+)$/.exec(url.pathname);
	if (!page && url.pathname !== "/api/apps/plugins" && url.pathname !== "/api/apps/plugins/catalog" &&
		url.pathname !== "/api/apps/plugins/local-catalog" && url.pathname !== "/api/apps/plugins/action") return undefined;
	if (mode !== "authenticated") return { code: 401, body: { error: ADMIN } };
	try {
		if (page) {
			const body = plugins.openPage(page[1], page[2]);
			if (!body) return { code: 403, body: { error: "插件页面不可用" } };
			return { code: 200, body, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox" } };
		}
		if (url.pathname === "/api/apps/plugins") {
			return { code: 200, body: { plugins: plugins.details() }, headers: { "Cache-Control": "no-store" } };
		}
		if (url.pathname === "/api/apps/plugins/catalog") return { code: 200, body: { catalog: catalog() } };
		if (url.pathname === "/api/apps/plugins/local-catalog") return { code: 200, body: { packages: localCatalog() }, headers: { "Cache-Control": "no-store" } };
		if (req.method !== "POST") return { code: 405, body: { error: "请求不支持" } };
		const body = await readJson(req, 6_500_000);
		if (!body) return { code: 400, body: { error: "请求格式不对" } };
		const action = body.action;
		let id = typeof body.id === "string" ? body.id : "";
		if (action === "catalog-install") {
			const { pin, bytes } = catalogBundle(id, body.digest);
			plugins.install(pin.source, bytes, pin);
		} else if (action === "local-install") {
			if (!/^[a-z][a-z0-9-]{0,47}$/.test(id) || typeof body.digest !== "string" || !/^[a-f0-9]{64}$/.test(body.digest)) throw new Error("Invalid plugin package");
			const pkg = localPackage(id);
			if (pkg.pin.sha256 !== body.digest) throw new Error("Plugin integrity mismatch");
			plugins.install(pkg.source, pkg.bytes, pkg.pin);
			id = pkg.pin.id;
		} else if (action === "review-release" || action === "switch-release") {
			const artifact = body.rollback === true ? plugins.store.previous(id) : catalogBundle(id, body.digest);
			if (action === "review-release") return { code: 200, body: plugins.review(artifact) };
			if (body.digest !== artifact.pin.sha256 || typeof body.expected !== "string" || !Array.isArray(body.approved) ||
				!body.approved.every(key => typeof key === "string")) throw new Error("Invalid release approval");
			await plugins.changeRelease(artifact, body.expected, body.approved);
		} else if (action === "install") {
			const { source, bytes, pin } = localBundle(String(body.filename ?? ""), String(body.data ?? ""));
			plugins.install(source, bytes, pin);
			id = pin.id;
		} else if (action === "connect") {
			if (!/^[a-z][a-z0-9-]{0,47}$/.test(id)) throw new Error("Invalid plugin id");
			const token = typeof body.token === "string" ? body.token : "";
			if (!/^[A-Za-z0-9._~-]{16,512}$/.test(token)) throw new Error("Invalid plugin credential");
			await plugins.connectExternal(id, endpointFrom(body), token, { remember: body.remember === true });
		} else if (action === "reconnect") {
			await plugins.reconnect(id);
		} else if (action === "remember") {
			plugins.remember(id);
		} else if (action === "forget") {
			plugins.forget(id);
		} else if (action === "start") {
			await plugins.startManaged(id);
		} else if (action === "probe") {
			await plugins.probe(id);
		} else if (action === "disable") {
			await plugins.disable(id, body.mode === "cancel" ? 0 : 1500);
		} else if (action === "uninstall") {
			await plugins.uninstall(id, body.mode === "cancel" ? 0 : 1500);
		} else if (action === "clear-data") {
			plugins.clearData(id);
		} else if (action === "grant-entry") {
			if (!/^[a-z][a-z0-9-]{0,47}$/.test(id) || typeof body.entry !== "string" || !Array.isArray(body.approved) || body.approved.length > 10 || !body.approved.every(item => typeof item === "string")) {
				throw new Error("Invalid plugin entry grant");
			}
			plugins.grantPage(id, body.entry, body.approved as string[]);
		} else if (action === "revoke-entry") {
			if (typeof body.entry !== "string") throw new Error("Invalid plugin entry");
			plugins.revokePage(id, body.entry);
		} else if (action === "grant-tool") {
			if (!/^[a-z][a-z0-9-]{0,47}$/.test(id) || typeof body.tool !== "string" || !Array.isArray(body.approved) || body.approved.length > 10 || !body.approved.every(item => typeof item === "string")) {
				throw new Error("Invalid plugin tool grant");
			}
			plugins.grantTool(id, body.tool, body.approved as string[]);
		} else if (action === "revoke-tool") {
			if (typeof body.tool !== "string") throw new Error("Invalid plugin tool");
			plugins.revokeTool(id, body.tool);
		} else {
			return { code: 400, body: { error: "不支持的插件操作" } };
		}
		ctx.onPluginsChanged?.();
		const details = plugins.details();
		return { code: 200, body: { plugins: details, plugin: details.find(item => item.id === id) } };
	} catch (error) {
		return { code: 400, body: { error: safeError(error) } };
	}
}
