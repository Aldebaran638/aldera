// Route for the enabled application list returned to the client shell.
import { plugins } from "../../plugins/runtime.mts";
import type { AppResult, NativeRequestContext } from "../types.mts";

export async function handleAppListRoute(ctx: NativeRequestContext): Promise<AppResult | undefined> {
	const { url, apps } = ctx;
	if (url.pathname === "/api/apps") {
		const entries = ctx.mode === "authenticated" ? plugins.entries() : [];
		const pages = entries.filter(item => item.slot === "apps").map(({ plugin, entry, title }) => ({ plugin, entry, title }));
		return { code: 200, body: entries.length ? { apps, pages, entries } : { apps } };
	}
	return undefined;
}
