// Public Skill write path for explicit AI/user save actions.
import { skillRoots, writeSkill } from "./skill-store.mts";
export function writeSkillAction(projectRoot: string, agentDir: string, scope: "user" | "project", name: string, data: { description: string; body: string; hidden?: boolean }) {
	const roots = skillRoots(projectRoot, agentDir);
	return writeSkill(roots[scope], name, data, { agentDir, scope, actor: "ai" });
}
