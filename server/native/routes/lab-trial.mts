// Lab execution preflight/trial route. Environment problems never switch the model or start a run.
import type { AppResult, NativeRequestContext } from "../types.mts";
import { readJson } from "../http.mts";
import { defaultLabRoot } from "../../lab/lab-batches-app.mts";
import { labTrialStart, labTrialState } from "../../lab/lab-trial.mts";

export async function handleLabTrialRoutes(ctx: NativeRequestContext): Promise<AppResult | undefined> {
	const { req, url, mode } = ctx;
	if (url.pathname === "/api/apps/lab/trial") {
		if (mode !== "authenticated") return {code:401,body:{error:"需要鉴权"}};
		if (req.method === "GET") {
			try { return {code:200,body:labTrialState(defaultLabRoot())}; }
			catch (error) { return {code:500,body:{error:error instanceof Error?error.message:String(error)}}; }
		}
		if (req.method !== "POST") return {code:405,body:{error:"请求不支持"}};
		const body = await readJson(req, 16000);
		if (!body) return {code:400,body:{error:"请求格式不对"}};
		return labTrialStart(defaultLabRoot(), body);
	}

	return undefined;
}
