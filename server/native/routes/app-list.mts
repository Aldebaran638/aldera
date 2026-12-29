// Route for the enabled application list returned to the client shell.
import { plugins } from "../../plugins/runtime.mts";
import type { AppResult, NativeRequestContext } from "../types.mts";

export async function handleAppListRoute(ctx: NativeRequestContext): Promise<AppResult | undefined> {
	const { url, apps } = ctx;
	if (url.pathname === "/api/apps") {
		const pages = ctx.mode === "authenticated" ? plugins.pages() : [];
		return { code: 200, body: pages.length ? { apps, pages } : { apps } };
	}
	return undefined;
}
