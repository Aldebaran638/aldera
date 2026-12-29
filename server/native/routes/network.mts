// Network rules application routes.
import type { AppResult, NativeRequestContext } from "../types.mts";
import { allowForContainer, defaultNetworkPaths, readNetworkState, revokeForContainer } from "../../network/network-api.mts";

export async function handleNetworkRoute(ctx: NativeRequestContext): Promise<AppResult | undefined> {
	const { req, url } = ctx;
	if (url.pathname === "/api/apps/network") {
		// The phone may read the state and change rules for one container; the global layer stays read-only.
		const paths = defaultNetworkPaths();
		if (req.method === "GET") return { code: 200, body: readNetworkState(paths) };
		const action = url.searchParams.get("action");
		const container = url.searchParams.get("container") ?? "";
		const target = url.searchParams.get("target") ?? "";
		if (action !== "allow" && action !== "revoke") return { code: 400, body: { error: "action 必须是 allow 或 revoke" } };
		try {
			const state = action === "allow" ? allowForContainer(paths, container, target) : revokeForContainer(paths, container, target);
			return { code: 200, body: state };
		} catch (error) {
			return { code: 400, body: { error: error instanceof Error ? error.message : String(error) } };
		}
	}

	return undefined;
}
