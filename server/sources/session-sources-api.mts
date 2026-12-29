// Session source overview: registered tools/events plus the Skill catalog, composed from feature APIs.
import { listSessionTools, type SessionLike } from "../sessions/session-tools.mts";
import { sessionSkillsSnapshot, type SessionSkillContext } from "../skills/skill-session-api.mts";
import type { Trace } from "../sessions/session-events.mts";

export function readSessionSources(session: SessionLike & SessionSkillContext, trace?: Pick<Trace, "list">) {
	const events = (trace?.list() ?? []).slice(0, 40);
	return { ...listSessionTools(session), skills: sessionSkillsSnapshot(session), events };
}
