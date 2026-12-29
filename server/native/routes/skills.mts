// File-level Skill management catalog and mutation routes.
import { homedir } from "node:os";
import { join } from "node:path";
import type { AppResult, NativeRequestContext } from "../types.mts";
import { skillsStatus, writeSkillSetting } from "../../skills/skills-api.mts";

export async function handleSkillsRoute(ctx: NativeRequestContext): Promise<AppResult | undefined> {
	const { req, url } = ctx;
	if (url.pathname === "/api/apps/skills") {
		// Skill management is file-level, like prompts: it works on cwd + agentDir and never needs a live session.
		// No cwd means no project identity: only the personal scope is reported, never the server's own directory.
		const agentDir = process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent");
		const cwd = url.searchParams.get("cwd") ?? undefined;
		if (req.method === "POST") return await writeSkillSetting(req, cwd, agentDir);
		return { code: 200, body: skillsStatus(cwd, agentDir) };
	}

	return undefined;
}
