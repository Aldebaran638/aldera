// Native and optional host application entry point. Called only after Mobile's checkAuth.
// Route modules live under server/native/routes; this file keeps the legacy appResponse contract.
import type http from "node:http";
import type { AppMode, AppResult, NativeRequestContext, SessionLookup } from "./native/types.mts";
import { DEFAULT_GRANT, enabledApps } from "./native/catalog.mts";
import { labPreview } from "./native/routes/lab-preview.mts";
import { cockpitRequestRole } from "./native/routes/cockpit.mts";
import { appRequestAllowed, postGuardNativeRoutes, preGuardNativeRoutes } from "./native/registry.mts";

export { DEFAULT_GRANT, enabledApps };
export { startBackfill } from "./usage/local-ledger.mts";
export type { SessionLookup };

export async function appResponse(req: http.IncomingMessage, url: URL, mode: AppMode,
	grantPath = process.env.PI_MOBILE_COCKPIT_GRANT ?? DEFAULT_GRANT, port = 18474,
	lookup?: SessionLookup, onFeedbackToggle?: (enabled: boolean) => void,
	onPluginsChanged?: () => void): Promise<AppResult> {
	const preview = await labPreview(req, url);
	if (preview) return preview;
	const { origin, host } = req.headers;
	if (!host || (origin !== undefined && origin !== `https://${host}` && origin !== `http://${host}`)
		|| req.headers["sec-fetch-site"] === "cross-site") return { code: 403, body: { error: "来源不允许" } };
	const ctx: NativeRequestContext = { req, url, mode, grantPath, port, lookup, onFeedbackToggle, onPluginsChanged };
	for (const handler of preGuardNativeRoutes) {
		const result = await handler(ctx);
		if (result) return result;
	}
	const { write } = cockpitRequestRole(req, url);
	if (!appRequestAllowed(req, url, write)) return { code: 400, body: { error: "请求不支持" } };
	ctx.apps = enabledApps(mode, grantPath);
	for (const handler of postGuardNativeRoutes) {
		const result = await handler(ctx);
		if (result) return result;
	}
	return { code: 404, body: { error: "应用不可用" } };
}
