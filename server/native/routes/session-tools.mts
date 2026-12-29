// Tools, request inspection, trace, and session Skill view routes.
import { homedir } from "node:os";
import { join } from "node:path";
import type { AppResult, NativeRequestContext } from "../types.mts";
import { readJson } from "../http.mts";
import { listSessionTools } from "../../sessions/session-tools.mts";
import { listSessionSkills } from "../../skills/session-skills.mts";
import { disabledSkills, setDisabledSkills } from "../../skills/skill-session.mts";
import { editSkillBody, readSkillBody, trashSkillAt } from "../../skills/skill-session-edit.mts";
import { applyToolSelection } from "../../agent/tool-selection.mts";
import { sessionInspection } from "../../agent/request-wiring.mts";
import { unifiedTimeline } from "../../lab/lab-trace-view.mts";
import { attachRealUsage, estimateOccupancy, realUsageFor, type Occupancy } from "../../sessions/context-occupancy.mts";

export async function handleSessionToolsRoute(ctx: NativeRequestContext): Promise<AppResult | undefined> {
	const { req, url, mode, lookup } = ctx;
	if (url.pathname === "/api/apps/tools") {
		if (url.searchParams.get("view") === "trace") {
			if (mode !== "authenticated") return { code: 401, body: { error: "需要鉴权" } };
			if (req.method !== "GET") return { code: 405, body: { error: "轨迹只支持读取" } };
		}
		if (url.searchParams.get("view") === "requests") {
			if (mode !== "authenticated") return { code: 401, body: { error: "需要鉴权" } };
			if (req.method !== "GET" && req.method !== "POST") return { code: 405, body: { error: "请求检查只支持读取和清理" } };
		}
		// Every name here is read from the running session: tools it registered, events an extension registered.
		const toolFile = url.searchParams.get("sessionFile") ?? "";
		const found = lookup?.(toolFile);
		if (!found) return { code: 409, body: { error: "会话未打开，先在手机上打开这个会话" } };
		const session = found.session;
		// The Skill roots decide whether a shadowed file is personal or project; the catalog needs both.
		const skillRootsArg = { cwd: session.sessionManager.getHeader()?.cwd,
			agentDir: process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent") };
		// Clearing drops only the captured records for this session; the session file and its messages are untouched.
		if (url.searchParams.get("view") === "requests" && req.method === "POST") {
			if (url.searchParams.get("environment") !== "host") return { code: 400, body: { error: "仅支持当前本机会话的记录" } };
			const inspection = sessionInspection(session);
			const cleared = inspection?.clear({ environment: "host", sessionFile: toolFile }) ?? 0;
			return { code: 200, body: { cleared, retention: "仅本次进程内存，重启后为空", capacity: inspection?.capacity() ?? 400 } };
		}
		if (req.method === "GET") {
			// The body as it is on disk right now, located through this session (so the cwd is never guessed).
			if (url.searchParams.get("view") === "skill") {
				const name = url.searchParams.get("name") ?? "";
				const file = url.searchParams.get("file") ?? undefined;
				const cwd = session.sessionManager.getHeader()?.cwd ?? process.cwd();
				const agentDir = process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent");
				try {
					return { code: 200, body: readSkillBody(session, { cwd, agentDir }, name, file) };
				} catch (error) {
					return { code: 400, body: { error: error instanceof Error ? error.message : String(error) } };
				}
			}
			if (url.searchParams.get("view") === "requests") {
				if (url.searchParams.get("environment") !== "host") return { code: 400, body: { error: "仅支持当前本机会话的记录" } };
				const inspection = sessionInspection(session);
				// Segment loading: a long part can be read in a range instead of loading it whole.
				const slicePart = url.searchParams.get("part");
				const sliceRequestId = url.searchParams.get("requestId");
				const sliceFrom = url.searchParams.get("from");
				if (slicePart && sliceRequestId && sliceFrom !== null) {
					const from = Math.max(0, Number(sliceFrom) || 0);
					const len = Math.max(1, Math.min(64 * 1024, Number(url.searchParams.get("len") ?? 4096) || 4096));
					const row = (inspection?.get({ environment: "host", sessionFile: toolFile }, sliceRequestId) ?? []).find(candidate => candidate.part === slicePart);
					if (!row) return { code: 404, body: { error: "找不到这个分块" } };
					return { code: 200, body: { part: row.part, requestId: sliceRequestId, from, len, total: row.text.length, truncated: row.truncated, text: row.text.slice(from, from + len) } };
				}
				const snapshots = inspection?.list({ environment: "host", sessionFile: toolFile,
					replyId: url.searchParams.get("replyId") ?? undefined,
					requestId: url.searchParams.get("requestId") ?? undefined }) ?? [];
				// Per-request occupancy: estimate each part from the captured text and juxtapose the provider's real report for the bound reply.
				const byRequest = new Map<string, { parts: Map<string, string>; replyId?: string }>();
				for (const snapshot of snapshots) {
					const group = byRequest.get(snapshot.requestId) ?? { parts: new Map<string, string>() };
					group.parts.set(snapshot.part, snapshot.text);
					if (snapshot.replyId) group.replyId = snapshot.replyId;
					byRequest.set(snapshot.requestId, group);
				}
				const occupancy: Occupancy[] = [...byRequest.entries()].map(([requestId, group]) =>
					({ requestId, ...attachRealUsage(estimateOccupancy([...group.parts.entries()].map(([part, text]) => ({ part, text }))),
					group.replyId ? realUsageFor(toolFile, group.replyId) : undefined) }));
				return { code: 200, body: {
					boundary: "pre-send", providerReceipt: "unknown", history: "captured-only", attemptBoundary: "payload-callback", hiddenTransportRetries: "unknown",
					// Unsent: the provider may add transport or auth fields after onPayload; they are not observable here.
					unsent: "provider-side transport and auth fields added after onPayload are not observable",
					retention: "仅本次进程内存，重启后为空",
					capacity: inspection?.capacity() ?? 400,
					usage: inspection?.usage(),
					snapshots,
					occupancy,
				} };
			}
			// The unified timeline puts the captured pre-send parts on their send step and diffs adjacent sends,
			// so the reader sees what changed between requests without a second copy of the request.
			if (url.searchParams.get("view") === "trace") {
				if (url.searchParams.get("environment") !== "host") return { code: 400, body: { error: "仅支持当前本机会话的记录" } };
				const inspection = sessionInspection(session);
				const capture = inspection?.list({ environment: "host", sessionFile: toolFile }) ?? [];
				return { code: 200, body: {
					boundary: "pre-send", providerReceipt: "unknown", retention: "仅本次进程内存，重启后为空",
					usage: inspection?.usage(),
					steps: found.trace ? unifiedTimeline(found.trace, capture, { environment: "host", sessionFile: toolFile }) : [],
				} };
			}
			// The trace is what the session really recorded around this conversation, newest first.
			const events = (found.trace?.list() ?? []).slice(0, 40);
			return { code: 200, body: { ...listSessionTools(session), skills: listSessionSkills(session, disabledSkills(session.sessionManager), skillRootsArg), events } };
		}
		const body = await readJson(req);
		if (!body) return { code: 400, body: { error: "请求格式不对" } };
		const names = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
		const skillView = () => listSessionSkills(session, disabledSkills(session.sessionManager), skillRootsArg);
		// Session-level Skill state: disabling writes a session record, editing the body writes the shared file.
		if (body.skillDisabled !== undefined) {
			const disabled = setDisabledSkills(session, names(body.skillDisabled));
			return { code: 200, body: { ...listSessionTools(session), skills: skillView(), events: (found.trace?.list() ?? []).slice(0, 40), disabled } };
		}
		if (typeof body.skillName === "string" && (typeof body.skillBody === "string" || body.skillTrash === true)) {
			const cwd = session.sessionManager.getHeader()?.cwd ?? process.cwd();
			const agentDir = process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent");
			// A covered row shares its name with the winner, so the file decides which one is meant.
			const file = typeof body.skillFile === "string" ? body.skillFile : undefined;
			try {
				const result = typeof body.skillBody === "string"
					? editSkillBody(session, { cwd, agentDir }, body.skillName, body.skillBody, file)
					: trashSkillAt(session, { cwd, agentDir }, body.skillName, file);
				return { code: 200, body: { ...result, ...listSessionTools(session), skills: skillView() } };
			} catch (error) {
				return { code: 400, body: { error: error instanceof Error ? error.message : String(error) } };
			}
		}
		const result = applyToolSelection(session, { enable: names(body.enable), disable: names(body.disable) });
		return { code: 200, body: { ...listSessionTools(session), events: (found.trace?.list() ?? []).slice(0, 40), selection: result } };
	}

	return undefined;
}
