// Recent sessions for the sidebar must come from bounded head/tail reads, not full transcript scans.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {listRecentSessionInfos, listSessionInfosForCwd} from "../server/sessions/recent-sessions.mts";

const root = await fs.mkdtemp(path.join(os.tmpdir(), "pi-recent-sessions-"));
try {
	const dir = path.join(root, "--project--");
	await fs.mkdir(dir, {recursive: true});
	const now = Date.now();
	const lines = (entries: unknown[]) => entries.map(entry => JSON.stringify(entry)).join("\n") + "\n";

	const oldFile = path.join(dir, "old.jsonl");
	await fs.writeFile(oldFile, lines([
		{type: "session", id: "old", timestamp: new Date(now - 60000).toISOString(), cwd: "/old"},
		{type: "session_info", name: "旧会话"},
		{type: "message", timestamp: new Date(now - 50000).toISOString(), message: {role: "user", content: [{type: "text", text: "旧消息"}]}},
	]));

	const recentFile = path.join(dir, "recent.jsonl");
	const filler = {type: "message", timestamp: new Date(now - 10000).toISOString(), message: {role: "assistant", content: [{type: "text", text: "x".repeat(1200)}]}};
	const entries: unknown[] = [
		{type: "session", id: "recent", timestamp: new Date(now - 120000).toISOString(), cwd: "/recent"},
		{type: "message", timestamp: new Date(now - 110000).toISOString(), message: {role: "user", content: [{type: "text", text: "第一条用户消息"}]}},
	];
	while (lines(entries).length < 2 * 1024 * 1024) entries.push(filler);
	entries.push({type: "session_info", name: "最近会话"});
	entries.push({type: "message", timestamp: new Date(now - 1000).toISOString(), message: {role: "assistant", content: [{type: "text", text: "最后回复"}]}});
	await fs.writeFile(recentFile, lines(entries));
	await fs.utimes(recentFile, new Date(now), new Date(now));

	const result = await listRecentSessionInfos(root, 5);
	assert.equal(result.length, 2);
	assert.equal(result[0].path, recentFile);
	assert.equal(result[0].id, "recent");
	assert.equal(result[0].name, "最近会话");
	assert.equal(result[0].firstMessage, "第一条用户消息");
	assert.ok(result[0].modified.getTime() >= now - 2000);
	assert.equal(result[1].id, "old");
	const pinned = await listRecentSessionInfos(root, 1, [oldFile]);
	assert.equal(pinned.length, 1);
	assert.equal(pinned[0].path, oldFile);
	console.log("PASS: recent sessions read header/first message/name/tail activity without full scan and keep pinned running files");

	// A huge trailing line (bigger than the 256KB tail window) hides earlier entries from the tail scan;
	// the session must still sort by file activity instead of falling back to its old header timestamp.
	const hugeFile = path.join(dir, "huge.jsonl");
	const hugeFiller = JSON.stringify({type: "message", timestamp: new Date(now - 70000).toISOString(), message: {role: "assistant", content: [{type: "text", text: "y".repeat(8000)}]}});
	const hugeLines = [JSON.stringify({type: "session", id: "huge", timestamp: new Date(now - 200000).toISOString(), cwd: "/huge"}),
		JSON.stringify({type: "message", timestamp: new Date(now - 190000).toISOString(), message: {role: "user", content: [{type: "text", text: "巨大尾部会话"}]}})];
	const hugePrefix = hugeLines.map(line => line + "\n").join("") + Array.from({length: 1100}, () => hugeFiller + "\n").join("");
	const hugeTail = JSON.stringify({type: "message", timestamp: new Date(now - 500).toISOString(), message: {role: "assistant", content: [{type: "text", text: "z".repeat(300000)}]}});
	await fs.writeFile(hugeFile, hugePrefix + hugeTail);
	await fs.utimes(hugeFile, new Date(now), new Date(now));
	const hugeList = await listRecentSessionInfos(root, 5);
	const huge = hugeList.find(row => row.id === "huge");
	assert.ok(huge, "huge trailing line session must stay in the recent list");
	assert.ok(huge.modified.getTime() >= now - 5000, "fallback must use file mtime, not the old header timestamp");

	const cwd = "/workspace/example";
	const encoded = "--workspace-example--";
	const cwdDir = path.join(root, encoded);
	await fs.mkdir(cwdDir, {recursive: true});
	await fs.writeFile(path.join(cwdDir, "one.jsonl"), lines([
		{type: "session", id: "one", timestamp: new Date(now - 5000).toISOString(), cwd},
		{type: "message", timestamp: new Date(now - 4000).toISOString(), message: {role: "user", content: [{type: "text", text: "你好"}]}},
		{type: "message", timestamp: new Date(now - 3000).toISOString(), message: {role: "assistant", content: [{type: "text", text: "第一条回复"}]}},
		{type: "session_info", name: "会话一"},
		{type: "message", timestamp: new Date(now - 1000).toISOString(), message: {role: "assistant", content: [{type: "text", text: "第二条回复"}]}},
	]));
	const cwdRows = await listSessionInfosForCwd(root, cwd);
	assert.equal(cwdRows.length, 1);
	assert.equal(cwdRows[0].id, "one");
	assert.equal(cwdRows[0].cwd, cwd);
	assert.equal(cwdRows[0].name, "会话一");
	assert.equal(cwdRows[0].firstMessage, "你好");
	assert.equal(cwdRows[0].messageCount, 3);
	console.log("PASS: cwd session list counts messages without full transcript parsing");
} finally {
	await fs.rm(root, {recursive: true, force: true});
}
