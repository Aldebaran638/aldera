// Issue 18: tasks.update contract — partial reads unlock edits, model schema has no
// phone-only archive kinds, batch items carry key/depends, batch changes are atomic,
// and zero-acceptance tasks report acceptanceCount and complete cleanly.
process.env.PI_MOBILE_TASK_CONTEXT = "v2";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createAgentSession, SessionManager } from "../server/agent/pi.mts";
import { Checklist } from "../server/tasks/checklist.mts";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "pi-task-contract-"));
const agentDir = path.join(root, "agent");
const sessions = path.join(root, "sessions");
fs.mkdirSync(agentDir);
process.env.PI_CODING_AGENT_DIR = agentDir;
process.env.PI_OFFLINE = "1";
async function open(manager: SessionManager) {
	const { session } = await createAgentSession({ cwd: root, agentDir, sessionManager: manager });
	const checklist = new Checklist();
	const update = checklist.attach(session);
	return { session, checklist, update };
}

try {
	const manager = SessionManager.create(root, sessions);
	manager.appendMessage({ role: "user", content: "start", timestamp: Date.now() });
	const { session, checklist, update } = await open(manager);

	// Seed two tasks without any read first (initial board is empty, so writes are allowed).
	const seeded = await update.execute({ items: [
		{ text: "first", status: "pending", key: "first" },
		{ text: "second", status: "pending", key: "second", depends: ["first"] },
	] }) as { added: { id: string }[] };
	const [first, second] = seeded.added;
	assert.ok(first && second, "batch items with key/depends are added");
	const rows = checklist.snapshot().project;
	assert.deepEqual(rows.find(row => row.id === second.id)?.depends, [first.id], "key resolves to the real id");

	// The model schema must not expose phone-only archive kinds.
	const paramsJson = JSON.stringify(update.parameters);
	assert.ok(!/"kind":\s*\{[^}]*"archive"/.test(paramsJson), "model change schema has no archive kind");
	assert.ok(!paramsJson.includes('"unarchive"'), "model change schema has no unarchive kind");
	assert.ok(paramsJson.includes('"changes"'), "batch changes are exposed");

	// Compact summary reports acceptanceCount for every row.
	const board = await update.execute({ read: true }) as { rows: { id: string; acceptanceCount: number }[] };
	assert.ok(board.rows.every(row => row.acceptanceCount === 0), "summary carries acceptanceCount");

	// Simulate a phone-side edit: the digest moves on without refreshing the model's baseline.
	await checklist.edit(session, checklist.snapshot().revision, { list: "project", change: { kind: "rename", id: second.id, text: "phone edit" } });
	// A partial read unlocks edits for exactly the ids it returned; others still need a full read.
	await update.execute({ read: { ids: [first.id] } });
	await assert.rejects(
		() => update.execute({ list: "project", change: { kind: "rename", id: second.id, text: "blocked" } }),
		/read:true/,
	);
	await update.execute({ list: "project", change: { kind: "rename", id: first.id, text: "first renamed" } });
	assert.equal(checklist.snapshot().project.find(row => row.id === first.id)?.text, "first renamed");

	// A child listed before its parent keeps the parent link, and its group follows the parent.
	const reordered = await update.execute({ items: [
		{ text: "child first", status: "pending", parent: "pf" },
		{ text: "parent later", status: "pending", key: "pf" },
	] }) as { added: { id: string; text: string }[] };
	const childRow = checklist.snapshot().project.find(row => row.text === "child first")!;
	const parentRow = checklist.snapshot().project.find(row => row.text === "parent later")!;
	assert.equal(childRow.parent, parentRow.id, "child-before-parent keeps the parent");
	assert.equal(childRow.group, parentRow.group, "child inherits the parent group");

	// After a digest change, ids read at the old digest no longer unlock edits.
	await checklist.edit(session, checklist.snapshot().revision, { list: "project", change: { kind: "rename", id: second.id, text: "phone again" } });
	await update.execute({ read: { ids: [second.id] } });
	await assert.rejects(
		() => update.execute({ list: "project", change: { kind: "rename", id: first.id, text: "stale unlock" } }),
		/read:true/,
	);

	// Batch changes apply atomically: a bad second edit saves nothing.
	await update.execute({ read: true });
	const before = checklist.snapshot().project.map(row => row.text);
	await assert.rejects(
		() => update.execute({ list: "project", changes: [
			{ kind: "rename", id: first.id, text: "should not stick" },
			{ kind: "rename", id: "U999999", text: "missing" },
		] }),
		/未找到任务/,
	);
	assert.deepEqual(checklist.snapshot().project.map(row => row.text), before, "failed batch changes save nothing");
	const batch = await update.execute({ list: "project", changes: [
		{ kind: "rename", id: first.id, text: "batch one" },
		{ kind: "rename", id: second.id, text: "batch two" },
	] }) as { ok: boolean; changed: string[] };
	assert.equal(batch.ok, true);
	assert.deepEqual(batch.changed.sort(), [first.id, second.id].sort());

	// Zero-acceptance task completes with an empty checks array.
	await update.execute({ read: true });
	const done = await update.execute({ id: first.id, status: "done", checks: [] }) as { ok: boolean };
	assert.equal(done.ok, true);
	assert.equal(checklist.snapshot().project.find(row => row.id === first.id)?.status, "done");

	session.dispose();
	console.log("PASS issue 18: partial reads, model schema, batch items/changes, acceptanceCount");
} finally {
	fs.rmSync(root, { recursive: true, force: true });
}