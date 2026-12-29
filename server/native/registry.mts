// Dispatch table for native application route modules. Route modules own their paths and data access.
import type http from "node:http";
import type { AppResult, NativeRequestContext } from "./types.mts";
import { handleWebReadingRoute } from "./routes/web-reading.mts";
import { handleLabEditorRoutes } from "./routes/lab-editor.mts";
import { handleLabHistoryRoutes } from "./routes/lab-history.mts";
import { handleLabTrialRoutes } from "./routes/lab-trial.mts";
import { handleCockpitConsole, handleCockpitLegacy } from "./routes/cockpit.mts";
import { handleAppListRoute } from "./routes/app-list.mts";
import { handlePluginsRoute } from "./routes/plugins.mts";
import { handleNetworkRoute } from "./routes/network.mts";
import { handleSessionToolsRoute } from "./routes/session-tools.mts";
import { handleSourcesRoute } from "./routes/sources.mts";
import { handleTaskAppsRoute } from "./routes/task-apps.mts";
import { handleIdeasRoute } from "./routes/ideas.mts";
import { handleFeedbackRoute } from "./routes/feedback.mts";
import { handleSkillsRoute } from "./routes/skills.mts";
import { handleUsageLedgerRoute } from "./routes/usage-ledger.mts";
import { handleUsageQuotaRoute } from "./routes/usage-quota.mts";

export type NativeRouteHandler = (ctx: NativeRequestContext) => Promise<AppResult | undefined>;

/** These routes predate the common method/query guard and keep their original response semantics. */
export const preGuardNativeRoutes: readonly NativeRouteHandler[] = [
	handleWebReadingRoute,
	handleLabEditorRoutes,
	handleLabHistoryRoutes,
	handleLabTrialRoutes,
	handleCockpitConsole,
];

/** Route modules that run after the common app request guard. */
export const postGuardNativeRoutes: readonly NativeRouteHandler[] = [
	handleAppListRoute,
	handlePluginsRoute,
	handleNetworkRoute,
	handleSessionToolsRoute,
	handleSourcesRoute,
	handleTaskAppsRoute,
	handleIdeasRoute,
	handleFeedbackRoute,
	handleSkillsRoute,
	handleUsageLedgerRoute,
	handleUsageQuotaRoute,
	handleCockpitLegacy,
];

const POST_WHITELIST = new Set([
	"/api/apps/aiusage/backfill",
	"/api/apps/quota/refresh",
	"/api/apps/network",
	"/api/apps/prompts",
	"/api/apps/tools",
	"/api/apps/skills",
	"/api/apps/ideas/file",
	"/api/apps/feedback",
	"/api/apps/task-app/ticket",
	"/api/apps/task-app/revert",
	"/api/apps/chat-app/ticket",
	"/api/apps/plugins/action",
]);
const QUERY_WHITELIST = new Set([
	"/api/apps/aiusage",
	"/api/apps/prompts",
	"/api/apps/network",
	"/api/apps/tools",
	"/api/apps/skills",
	"/api/apps/ideas/file",
	"/api/apps/feedback",
	"/api/apps/task-app",
	"/api/apps/task-app/versions",
	"/api/apps/chat-app",
]);

export function appRequestAllowed(req: http.IncomingMessage, url: URL, cockpitWrite: boolean): boolean {
	if (!cockpitWrite && req.method !== "GET" && !(req.method === "POST" && POST_WHITELIST.has(url.pathname))) return false;
	if (url.search && !QUERY_WHITELIST.has(url.pathname)) return false;
	return true;
}
