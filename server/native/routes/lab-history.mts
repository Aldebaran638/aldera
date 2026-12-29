// Lab history, review, report, trace, and preview-ticket routes; never starts execution.
import type { AppResult, NativeRequestContext } from "../types.mts";
import { readJson } from "../http.mts";
import { defaultLabRoot, labBatchAction, labBatchesState } from "../../lab/lab-batches-app.mts";
import { readTrialTrace } from "../../lab/lab-trace-store.mts";
import { issueLabPreviewTicket, PreviewError } from "../../lab/lab-preview.mts";
import { assertTraceReadable, getPublicReview, issueReviewPreviewTicket, ReviewError, revealBatchReview, saveReviewEvaluation, sealBatchReview } from "../../lab/lab-review.mts";
import { buildLabReport, ReportError } from "../../lab/lab-report.mts";

export async function handleLabHistoryRoutes(ctx: NativeRequestContext): Promise<AppResult | undefined> {
	const { req, url, mode } = ctx;
	if (url.pathname === "/api/apps/lab/report") {
		if (mode !== "authenticated") return {code:401,body:{error:"需要鉴权"}};
		if (req.method !== "GET") return {code:405,body:{error:"报告只支持读取"}};
		const batchId = url.searchParams.get("batchId") ?? "";
		if (!batchId) return {code:400,body:{error:"缺少批次号"}};
		try { return {code:200,body:buildLabReport(defaultLabRoot(), batchId)}; }
		catch (error) {
			const status = error instanceof ReportError ? error.status : (error instanceof Error && /盲评揭晓/.test(error.message) ? 409 : 404);
			return {code:status,body:{error:error instanceof Error ? error.message : "无法生成报告"}};
		}
	}
	if (url.pathname === "/api/apps/lab/review/reveal") {
		if (mode !== "authenticated") return {code:401,body:{error:"需要鉴权"}};
		if (req.method !== "POST") return {code:405,body:{error:"请求不支持"}};
		const body = await readJson(req, 16000);
		if (!body || typeof body.batchId !== "string") return {code:400,body:{error:"缺少批次号"}};
		try {
			revealBatchReview(defaultLabRoot(), body.batchId, { confirm: body.confirm === true, ...(typeof body.revision === "string" ? { revision: body.revision } : {}) });
			return {code:200,body:getPublicReview(defaultLabRoot(), body.batchId)};
		} catch (error) {
			const status = error instanceof ReviewError ? error.status : 500;
			return {code:status,body:{error:error instanceof Error ? error.message : "揭晓失败"}};
		}
	}
	if (url.pathname === "/api/apps/lab/review/evaluate") {
		if (mode !== "authenticated") return {code:401,body:{error:"需要鉴权"}};
		if (req.method !== "POST") return {code:405,body:{error:"请求不支持"}};
		const body = await readJson(req, 16000);
		if (!body || typeof body.batchId !== "string" || typeof body.ticket !== "string" || typeof body.revision !== "string") return {code:400,body:{error:"缺少批次、作品票据或修订号"}};
		const choice = body.choice;
		if (choice !== "usable" && choice !== "needs-work" && choice !== "later") return {code:400,body:{error:"评价选项不合法"}};
		try {
			saveReviewEvaluation(defaultLabRoot(), body.batchId, body.ticket, { choice, revision: body.revision, ...(typeof body.note === "string" ? { note: body.note } : {}), ...(body.selfMarked === true ? { selfMarked: true } : {}) });
			return {code:200,body:getPublicReview(defaultLabRoot(), body.batchId)};
		} catch (error) {
			const status = error instanceof ReviewError ? error.status : 500;
			return {code:status,body:{error:error instanceof Error ? error.message : "保存失败"}};
		}
	}
	if (url.pathname === "/api/apps/lab/review" || url.pathname === "/api/apps/lab/review/preview-ticket") {
		if (mode !== "authenticated") return {code:401,body:{error:"需要鉴权"}};
		if (url.pathname === "/api/apps/lab/review/preview-ticket") {
			if (req.method !== "POST") return {code:405,body:{error:"请求不支持"}};
			const body = await readJson(req, 16000);
			if (!body || typeof body.batchId !== "string" || typeof body.ticket !== "string") return {code:400,body:{error:"缺少批次或作品票据"}};
			try { return {code:200,body:issueReviewPreviewTicket(defaultLabRoot(), body.batchId, body.ticket)}; }
			catch (error) { return {code:error instanceof ReviewError ? error.status : 500,body:{error:error instanceof Error ? error.message : "无法预览"}}; }
		}
		if (req.method === "GET") {
			const batchId = url.searchParams.get("batchId") ?? "";
			if (!batchId) return {code:400,body:{error:"缺少批次号"}};
			try { return {code:200,body:getPublicReview(defaultLabRoot(), batchId)}; }
			catch (error) { return {code:error instanceof ReviewError ? error.status : 500,body:{error:error instanceof Error ? error.message : "读取失败"}}; }
		}
		if (req.method !== "POST") return {code:405,body:{error:"请求不支持"}};
		const body = await readJson(req, 16000);
		if (!body || typeof body.batchId !== "string") return {code:400,body:{error:"缺少批次号"}};
		try { return {code:200,body:sealBatchReview(defaultLabRoot(), body.batchId)}; }
		catch (error) { return {code:error instanceof ReviewError ? error.status : 400,body:{error:error instanceof Error ? error.message : "封批失败"}}; }
	}
	if (url.pathname === "/api/apps/lab/preview-ticket") {
		if (mode !== "authenticated") return {code:401,body:{error:"需要鉴权"}};
		if (req.method !== "POST") return {code:405,body:{error:"请求不支持"}};
		const body = await readJson(req, 16000);
		if (!body || typeof body.trialId !== "string") return {code:400,body:{error:"缺少试做号"}};
		try { return {code:200,body:issueLabPreviewTicket(defaultLabRoot(), body.trialId)}; }
		catch (error) {
			const status = error instanceof PreviewError ? error.status : 500;
			return {code:status,body:{error:error instanceof Error ? error.message : "无法预览"}};
		}
	}
	if (url.pathname === "/api/apps/lab/trace") {
		if (mode !== "authenticated") return {code:401,body:{error:"需要鉴权"}};
		if (req.method !== "GET") return {code:405,body:{error:"轨迹只支持读取"}};
		const trialId = url.searchParams.get("trialId") ?? "";
		if (!/^[A-Za-z0-9_-]{1,64}$/.test(trialId)) return {code:400,body:{error:"试做号不合法"}};
		const afterSeq = Number(url.searchParams.get("afterSeq") ?? 0);
		const limit = Number(url.searchParams.get("limit") ?? 100);
		try { assertTraceReadable(defaultLabRoot(), trialId); }
		catch (error) { return {code:error instanceof ReviewError ? error.status : 500,body:{error:error instanceof Error ? error.message : "轨迹暂不可读"}}; }
		const page = readTrialTrace(defaultLabRoot(), trialId, { afterSeq: Number.isFinite(afterSeq) ? afterSeq : 0, limit: Number.isFinite(limit) ? limit : 100 });
		if ("error" in page) return {code:404,body:{error:page.error}};
		return {code:200,body:page};
	}
	if (url.pathname === "/api/apps/lab/batches") {
		if (mode !== "authenticated") return {code:401,body:{error:"需要鉴权"}};
		if (req.method === "GET") {
			try { return {code:200,body:labBatchesState(defaultLabRoot())}; }
			catch (error) { return {code:500,body:{error:error instanceof Error?error.message:String(error)}}; }
		}
		if (req.method !== "POST") return {code:405,body:{error:"请求不支持"}};
		const body = await readJson(req, 64000);
		if (!body) return {code:400,body:{error:"请求格式不对"}};
		return labBatchAction(defaultLabRoot(), body);
	}

	return undefined;
}
