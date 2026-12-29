// Route for the enabled application list returned to the client shell.
import type { AppResult, NativeRequestContext } from "../types.mts";

export async function handleAppListRoute(ctx: NativeRequestContext): Promise<AppResult | undefined> {
	const { url, apps } = ctx;
	if (url.pathname === "/api/apps") return { code: 200, body: { apps } };
	return undefined;
}
