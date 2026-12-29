// Shared HTTP helpers for native application route modules.
import type http from "node:http";

export async function readJson(req: http.IncomingMessage, limit = 8192): Promise<Record<string, unknown> | undefined> {
	let text = "";
	req.setEncoding("utf8");
	for await (const chunk of req) {
		text += chunk;
		if (text.length > limit) return undefined;
	}
	try {
		const parsed: unknown = JSON.parse(text);
		return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : undefined;
	} catch {
		return undefined;
	}
}
