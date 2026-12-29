// Request/context inspection feature API: memory-only snapshots and unified trace views.
import type { AppResult } from "../native/types.mts";
import { sessionInspection } from "./request-wiring.mts";
import { unifiedTimeline } from "../lab/lab-trace-view.mts";
import { attachRealUsage, estimateOccupancy, realUsageFor, type Occupancy } from "../sessions/context-occupancy.mts";
import type { Trace } from "../sessions/session-events.mts";

type TraceLike = Pick<Trace, "list">;

export function clearRequestInspection(session: object, sessionFile: string, url: URL): AppResult {
	if (url.searchParams.get("environment") !== "host") return { code: 400, body: { error: "仅支持当前本机会话的记录" } };
	const inspection = sessionInspection(session);
	const cleared = inspection?.clear({ environment: "host", sessionFile }) ?? 0;
	return { code: 200, body: { cleared, retention: "仅本次进程内存，重启后为空", capacity: inspection?.capacity() ?? 400 } };
}

export function readRequestInspection(session: object, sessionFile: string, url: URL): AppResult {
	if (url.searchParams.get("environment") !== "host") return { code: 400, body: { error: "仅支持当前本机会话的记录" } };
	const inspection = sessionInspection(session);
	const slicePart = url.searchParams.get("part");
	const sliceRequestId = url.searchParams.get("requestId");
	const sliceFrom = url.searchParams.get("from");
	if (slicePart && sliceRequestId && sliceFrom !== null) {
		const from = Math.max(0, Number(sliceFrom) || 0);
		const len = Math.max(1, Math.min(64 * 1024, Number(url.searchParams.get("len") ?? 4096) || 4096));
		const row = (inspection?.get({ environment: "host", sessionFile }, sliceRequestId) ?? []).find(candidate => candidate.part === slicePart);
		if (!row) return { code: 404, body: { error: "找不到这个分块" } };
		return { code: 200, body: { part: row.part, requestId: sliceRequestId, from, len, total: row.text.length, truncated: row.truncated, text: row.text.slice(from, from + len) } };
	}
	const snapshots = inspection?.list({ environment: "host", sessionFile,
		replyId: url.searchParams.get("replyId") ?? undefined,
		requestId: url.searchParams.get("requestId") ?? undefined }) ?? [];
	const byRequest = new Map<string, { parts: Map<string, string>; replyId?: string }>();
	for (const snapshot of snapshots) {
		const group = byRequest.get(snapshot.requestId) ?? { parts: new Map<string, string>() };
		group.parts.set(snapshot.part, snapshot.text);
		if (snapshot.replyId) group.replyId = snapshot.replyId;
		byRequest.set(snapshot.requestId, group);
	}
	const occupancy: Occupancy[] = [...byRequest.entries()].map(([requestId, group]) =>
		({ requestId, ...attachRealUsage(estimateOccupancy([...group.parts.entries()].map(([part, text]) => ({ part, text }))),
		group.replyId ? realUsageFor(sessionFile, group.replyId) : undefined) }));
	return { code: 200, body: {
		boundary: "pre-send", providerReceipt: "unknown", history: "captured-only", attemptBoundary: "payload-callback", hiddenTransportRetries: "unknown",
		unsent: "provider-side transport and auth fields added after onPayload are not observable",
		retention: "仅本次进程内存，重启后为空",
		capacity: inspection?.capacity() ?? 400,
		usage: inspection?.usage(),
		snapshots,
		occupancy,
	} };
}

export function readUnifiedTrace(session: object, trace: TraceLike | undefined, sessionFile: string, url: URL): AppResult {
	if (url.searchParams.get("environment") !== "host") return { code: 400, body: { error: "仅支持当前本机会话的记录" } };
	const inspection = sessionInspection(session);
	const capture = inspection?.list({ environment: "host", sessionFile }) ?? [];
	return { code: 200, body: {
		boundary: "pre-send", providerReceipt: "unknown", retention: "仅本次进程内存，重启后为空",
		usage: inspection?.usage(),
		steps: trace ? unifiedTimeline(trace, capture, { environment: "host", sessionFile }) : [],
	} };
}
