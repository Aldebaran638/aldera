// Unauthenticated ticket capability for sandboxed lab previews.
import type { AppResult, NativeRequestContext } from "../types.mts";
import { defaultLabRoot } from "../../lab/lab-batches-app.mts";
import { PreviewError, resolveLabPreview } from "../../lab/lab-preview.mts";

export async function labPreview(req: NativeRequestContext["req"], url: URL): Promise<AppResult | undefined> {
	if ((req.method === "GET" || req.method === "HEAD") && url.pathname.startsWith("/api/apps/lab/preview/")) {
		const rest = url.pathname.slice("/api/apps/lab/preview/".length);
		const slash = rest.indexOf("/");
		const ticketRaw = slash >= 0 ? rest.slice(0, slash) : rest;
		const relRaw = slash >= 0 ? rest.slice(slash + 1) : "";
		let ticket; let rel;
		try { ticket = decodeURIComponent(ticketRaw); rel = decodeURIComponent(relRaw); }
		catch { return {code:400,body:{error:"预览路径不合法"}}; }
		if (!ticket) return {code:404,body:{error:"预览票据无效"}};
		try {
			const file = resolveLabPreview(defaultLabRoot(), ticket, rel);
			const csp = "sandbox allow-scripts; default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'none'; media-src 'self' data:; object-src 'none'; frame-src 'none'; worker-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'";
			return {code:200,body:file.data,type:file.type,headers:{"Content-Security-Policy":csp,"Access-Control-Allow-Origin":"*","Cache-Control":"no-store","Referrer-Policy":"no-referrer","Content-Length":String(file.data.length)}};
		} catch (error) {
			const status = error instanceof PreviewError ? error.status : 500;
			return {code:status,body:{error:error instanceof Error ? error.message : "预览不可用"}};
		}
	}

	return undefined;
}
