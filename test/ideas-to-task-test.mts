// Public task intake: an idea becomes a normal pending task and keeps its attachment metadata.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createAgentSession, SessionManager } from "../server/agent/pi.mts";
import { Checklist } from "../server/tasks/checklist.mts";

process.env.PI_OFFLINE = "1";
const root = fs.mkdtempSync(path.join(os.tmpdir(), "ideas-to-task-"));
const agentDir = path.join(root, "agent");
fs.mkdirSync(agentDir, { recursive: true });
process.env.PI_CODING_AGENT_DIR = agentDir;
try {
	fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({ providers: { fixture: {
		baseUrl: "http://127.0.0.1:1/v1", api: "openai-completions", apiKey: "fixture", models: [{ id: "local" }],
	} } }));
	fs.writeFileSync(path.join(agentDir, "settings.json"), JSON.stringify({ defaultProvider: "fixture", defaultModel: "local" }));
	const manager = SessionManager.create(root, path.join(agentDir, "sessions"));
	manager.appendMessage({ role: "user", content: "seed", timestamp: Date.now() });
	const { session } = await createAgentSession({ cwd: root, agentDir, sessionManager: manager });
	const checklist = new Checklist();
	checklist.attach(session);
	const file = path.join(root, ".pi", "ideas", "files", "abc-spec.png");
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, "png");
	const ideas = [
		{ id: "a".repeat(32), text: "带附件的灵感", files: [{ name: "spec.png", path: file, mime: "image/png", size: 3 }] },
		{ id: "b".repeat(32), text: "第二条灵感" },
	];
	const added = checklist.addFromIdeas(session, ideas);
	assert.equal(added.length, 2);
	assert.equal(added[0]?.text, "带附件的灵感");
	assert.equal(added[0]?.status, "pending");
	assert.equal(added[0]?.sourceIdeaId, ideas[0]!.id);
	assert.deepEqual(added[0]?.attachments, [{ name: "spec.png", path: file, mime: "image/png", size: 3 }]);
	assert.equal(added[1]?.attachments, undefined);
	// A second click does not duplicate already converted ideas.
	assert.throws(() => checklist.addFromIdeas(session, ideas), /所选灵感已经转为任务/);
	assert.equal(checklist.snapshot().project.length, 2);
	// The persisted task record carries the metadata too.
	const saved = manager.getEntries().findLast(entry => entry.type === "custom" && entry.customType === "mobile-requirements");
	assert.ok(saved && saved.type === "custom");
	const persisted = (saved.data as { items: { attachments?: unknown[]; sourceIdeaId?: string }[] }).items;
	assert.equal(persisted.length, 2);
	assert.deepEqual(persisted[0]?.attachments, added[0]?.attachments);
	// A long idea keeps a readable title and the rest in outcome, still preserving files.
	const long = "很长的灵感".repeat(120);
	const longAdded = checklist.addFromIdeas(session, [{ id: "c".repeat(32), text: long, files: ideas[0]!.files }]);
	assert.equal(longAdded[0]?.text.length, 512);
	assert.match(longAdded[0]?.outcome ?? "", /很长的灵感/);
	assert.equal(longAdded[0]?.attachments?.length, 1);
	session.dispose();
	console.log("PASS ideas-to-task public intake preserves attachments and deduplicates source ideas");
} finally {
	fs.rmSync(root, { recursive: true, force: true });
}
