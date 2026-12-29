// Session Skill feature API: views, body reads, and mutations kept in the skills module.
import { homedir } from "node:os";
import { join } from "node:path";
import type { AppResult } from "../native/types.mts";
import { listSessionTools } from "../sessions/session-tools.mts";
import type { Trace } from "../sessions/session-events.mts";
import { listSessionSkills, type SkillsSource } from "./session-skills.mts";
import { disabledSkills, setDisabledSkills, type SkillSession } from "./skill-session.mts";
import { editSkillBody, readSkillBody, trashSkillAt } from "./skill-session-edit.mts";

export type SessionSkillContext = SkillSession & SkillsSource & {
	sessionManager: SkillSession["sessionManager"] & { getHeader?(): { cwd?: string } | undefined };
};

function skillRoots(session: SessionSkillContext) {
	return { cwd: session.sessionManager.getHeader?.()?.cwd, agentDir: process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent") };
}

export function sessionSkillsSnapshot(session: SessionSkillContext) {
	return listSessionSkills(session, disabledSkills(session.sessionManager), skillRoots(session));
}

export function readSessionSkillBody(session: SessionSkillContext, url: URL): AppResult {
	const name = url.searchParams.get("name") ?? "";
	const file = url.searchParams.get("file") ?? undefined;
	const cwd = session.sessionManager.getHeader?.()?.cwd ?? process.cwd();
	const agentDir = process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent");
	try {
		return { code: 200, body: readSkillBody(session, { cwd, agentDir }, name, file) };
	} catch (error) {
		return { code: 400, body: { error: error instanceof Error ? error.message : String(error) } };
	}
}

export function mutateSessionSkills(session: SessionSkillContext, body: Record<string, unknown>, trace?: Pick<Trace, "list">): AppResult | undefined {
	const names = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
	const skillView = () => sessionSkillsSnapshot(session);
	if (body.skillDisabled !== undefined) {
		const disabled = setDisabledSkills(session, names(body.skillDisabled));
		return { code: 200, body: { ...listSessionTools(session), skills: skillView(), events: (trace?.list() ?? []).slice(0, 40), disabled } };
	}
	if (typeof body.skillName === "string" && (typeof body.skillBody === "string" || body.skillTrash === true)) {
		const cwd = session.sessionManager.getHeader?.()?.cwd ?? process.cwd();
		const agentDir = process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent");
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
	return undefined;
}
