// Build isolated, fictional upgrade-baseline samples without touching real sessions or paid services.
// Usage: node --experimental-strip-types test/plugin-baseline-fixture.mts [output-directory]
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createAgentSession, SessionManager } from "../server/agent/pi.mts";
import { MobileCollaboration, unresolvedPermissions } from "../server/agent/collaboration.mts";
import { GenerationJournal } from "../server/sessions/generation-journal.mts";
import { Handoff } from "../server/sessions/handoff.mts";
import { MessageQueue } from "../server/sessions/message-queue.mts";
import { Checklist } from "../server/tasks/checklist.mts";
import { createBatch, claimNextAttempt, setAttemptPhase, finishAttempt, setAttemptRating, readBatch } from "../server/lab/lab-batch.mts";
import { labBatchesState } from "../server/lab/lab-batches-app.mts";
import { UsageRecorder } from "../server/usage/ai-usage.mts";
import { aiUsageQuery } from "../apps/usage-hub/src/ai-usage-query.ts";
import { NetworkRules, decide } from "../server/network/network-rules.mts";
import { readNetworkState } from "../server/network/network-api.mts";
import { BrowserHost } from "../server/browser/browser.mts";

const originalHome = os.homedir();
const fixtureRoot = path.resolve(process.argv[2] ?? path.join(import.meta.dirname, "..", "uploads", "plugin-audit", "fixtures", "baseline-7c8bae7d"));
const home = path.join(fixtureRoot, "home");
const agentDir = path.join(fixtureRoot, "agent");
const workspace = path.join(fixtureRoot, "project");
const mobileDir = path.join(home, ".pi-mobile");
const fixedAt = 1767225600000; // 2026-01-01T00:00:00Z, stable fictional timestamps

fs.rmSync(fixtureRoot, { recursive: true, force: true });
for (const dir of [home, agentDir, workspace, mobileDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
process.env.HOME = home;
process.env.PI_CODING_AGENT_DIR = agentDir;
process.env.PI_MOBILE_WORKSPACE = workspace;
process.env.PI_MOBILE_FEEDBACK_DIR = path.join(fixtureRoot, "tool-feedback");
process.env.PI_MOBILE_BROWSER_PROFILE = path.join(fixtureRoot, "browser-profile");
process.env.PI_MOBILE_LAB_DIR = path.join(fixtureRoot, "lab");
process.env.PI_MOBILE_USAGE_FILE = path.join(fixtureRoot, "usage", "records.jsonl");
process.env.PI_MOBILE_OPENCODE_AUTO = "0";
process.env.PI_OFFLINE = "1";
delete process.env.PI_MOBILE_SOCKET;
delete process.env.PI_MOBILE_RELEASE_WEB;
delete process.env.PI_MOBILE_PORT;
if (!process.env.CHROME_BIN) {
	const browser = [
		path.join(originalHome, ".local/opt/microsoft-edge/msedge/msedge"),
		"/opt/microsoft/msedge/msedge", "/usr/bin/microsoft-edge-stable",
		"/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome",
	].find(candidate => fs.existsSync(candidate));
	if (browser) process.env.CHROME_BIN = browser;
}

fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({ providers: { fixture: {
	baseUrl: "http://127.0.0.1:1/v1", api: "openai-completions", apiKey: "fixture-not-a-secret",
	models: [{ id: "fixture-model", name: "Fixture Model", reasoning: true, input: ["text"] }],
} } }));
fs.writeFileSync(path.join(agentDir, "settings.json"), JSON.stringify({ defaultProvider: "fixture", defaultModel: "fixture-model" }));

const manager = SessionManager.create(workspace, path.join(agentDir, "sessions"));
manager.appendMessage({ role: "user", content: "fixture: show the baseline sample", timestamp: fixedAt });
manager.appendMessage({
	role: "assistant", content: [{ type: "text", text: "fixture answer for upgrade comparison" }],
	api: "openai-completions", provider: "fixture", model: "fixture-model",
	usage: { input: 10, output: 5, cacheRead: 2, cacheWrite: 1, totalTokens: 18, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
	stopReason: "stop", timestamp: fixedAt + 1000,
} as never);
manager.appendCustomEntry("mobile-permission-request", { id: "perm-fixture-1", tool: "bash", stage: "asked", at: "2026-01-01T00:00:00.000Z" });
manager.appendCustomEntry("mobile-permission-request", { id: "perm-fixture-2", tool: "edit", stage: "asked", at: "2026-01-01T00:00:01.000Z" });
manager.appendCustomEntry("mobile-permission-request", { id: "perm-fixture-2", tool: "edit", stage: "resolved", decision: "Allow once", at: "2026-01-01T00:00:02.000Z" });

const { session } = await createAgentSession({ cwd: workspace, agentDir, sessionManager: manager });
const sessionFile = session.sessionFile!;
assert.ok(fs.existsSync(sessionFile), "agent session file exists");

const checklist = new Checklist();
checklist.attach(session);
checklist.importProject(session, "## F · fixture\n- [ ] F01 fixture requirement\n- [ ] F02 second requirement");
checklist.setTaskMode(session, true);
const taskSnapshot = checklist.snapshot();

const queueFile = path.join(mobileDir, "queues", `${crypto.createHash("sha256").update(path.resolve(sessionFile)).digest("hex")}.json`);
fs.mkdirSync(path.dirname(queueFile), { recursive: true, mode: 0o700 });
const queueItem = (id: string, text: string) => ({
	id, text, input: text, expanded: text, files: [], images: [],
});
fs.writeFileSync(queueFile, JSON.stringify({
	version: 1, sessionId: manager.getSessionId(),
	steering: [queueItem("q-fixture-steer", "fixture queued steering message")],
	followUp: [queueItem("q-fixture-follow", "fixture queued follow-up message")],
}, null, 2), { mode: 0o600 });
const queue = new MessageQueue(path.dirname(queueFile), session, () => undefined, () => undefined);
const queueSnapshot = queue.snapshot();
assert.equal(queue.count, 2, "queue sample loads from isolated outbox");
assert.equal(queue.status("q-fixture-steer"), "saved");
queue.dispose();

const controller = new AbortController();
const journal = new GenerationJournal(path.join(mobileDir), workspace, 0, agentDir, () => undefined);
journal.begin(session, controller.signal);
journal.observe(session, { type: "message_update", assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "fixture partial output" } } as never);
const generationPending = journal.pending();
assert.equal(generationPending.length, 1, "one generation recovery record exists before abort");
const generationScope = fs.readdirSync(path.join(mobileDir, "generations"))[0]!;
const generationFile = path.join(mobileDir, "generations", generationScope, generationPending[0]!);
fs.copyFileSync(generationFile, path.join(fixtureRoot, "generation-sample.jsonl"));
controller.abort();
assert.equal(journal.pending().length, 0, "aborting removes live generation record");

let hooks: Parameters<typeof session.setInteractiveHooks>[0] | undefined;
const installHooks = session.setInteractiveHooks.bind(session);
session.setInteractiveHooks = value => { hooks = value; installHooks(value); };
const unresolvedBeforeAttach = unresolvedPermissions(manager.getEntries() as never);
assert.equal(unresolvedBeforeAttach.length, 1, "one stale asked permission is present before attach");
const mobile = new MobileCollaboration(workspace, () => () => undefined);
await mobile.attach(session, new Handoff());
mobile.setPermissionMode("allow");
assert.ok(hooks, "Mobile tool hooks are installed");
const call = async (action: string, input: Record<string, unknown>) =>
	(await hooks!.tool.execute("fixture-call", { action, input })).details as Record<string, unknown>;
const opened = await call("terminal.open", { name: "fixture-terminal", description: "isolated fixture", cwd: workspace });
const terminalId = String(opened.id);
const started = await call("terminal.execute", { id: terminalId, command: "printf 'fixture-terminal-42\\n'" });
assert.equal(started.state, "running");
let terminalInfo: Record<string, unknown> | undefined;
let terminalOutput = "";
for (let i = 0; i < 100; i++) {
	const listed = await call("terminal.list", {});
	terminalInfo = (listed.terminals as Record<string, unknown>[]).find(item => item.id === terminalId);
	const read = await call("terminal.read", { id: terminalId });
	terminalOutput = String(read.output ?? "");
	if (terminalInfo && (terminalInfo.command as Record<string, unknown> | undefined)?.state !== "running" && terminalOutput.includes("fixture-terminal-42")) break;
	await delay(30);
}
assert.match(terminalOutput, /fixture-terminal-42/);
fs.writeFileSync(path.join(fixtureRoot, "terminal-sample.json"), `${JSON.stringify({
	tool: "terminal", actions: ["terminal.open", "terminal.execute", "terminal.read", "terminal.list", "terminal.close"],
	command: "printf 'fixture-terminal-42\\n'", expectedOutput: "fixture-terminal-42",
	state: terminalInfo?.state, commandState: (terminalInfo?.command as Record<string, unknown> | undefined)?.state,
}, null, 2)}\n`, { mode: 0o644 });
await call("terminal.close", { id: terminalId });

const labStart = path.join(fixtureRoot, "lab-start");
fs.mkdirSync(labStart, { recursive: true });
const labRoot = path.join(fixtureRoot, "lab");
createBatch({
	labRoot, batchId: "fixture-batch-1", owner: "fixture-user", mode: "mock", mockScenario: "read",
	questions: [{ sample: "fixture-question", repeats: 1, startDirectory: labStart }],
	limits: { maxRequests: 2, maxTokens: 1000, timeoutMs: 5000 },
});
const attempt = claimNextAttempt(labRoot, "fixture-batch-1");
assert.ok(attempt);
setAttemptPhase(labRoot, "fixture-batch-1", attempt.id, "running");
finishAttempt(labRoot, "fixture-batch-1", attempt.id, { status: "done", trialId: "fixture-trial-1", stopReason: "delivered" });
setAttemptRating(labRoot, "fixture-batch-1", attempt.id, { state: "rated", note: "fixture usable" });
const labSnapshot = labBatchesState(labRoot);
assert.equal(readBatch(labRoot, "fixture-batch-1").attempts[0]?.phase, "done");

const usageDir = path.join(fixtureRoot, "usage");
const usage = new UsageRecorder(usageDir);
assert.equal(usage.record({ t: fixedAt + 2000, file: sessionFile, entry: "usage-fixture-1", provider: "fixture", model: "fixture-model", purpose: "chat", status: "ok", usage: { input: 10, output: 5, cacheRead: 2, cacheWrite: 1, reasoning: 3 } }), true);
assert.equal(usage.record({ t: fixedAt + 3000, file: sessionFile, entry: "usage-fixture-2", provider: "fixture", model: "fixture-model", purpose: "chat", status: "no-usage" }), true);
assert.equal(usage.record({ t: fixedAt + 2000, file: sessionFile, entry: "usage-fixture-1", provider: "fixture", model: "fixture-model", purpose: "chat", status: "ok", usage: { input: 99, output: 99, cacheRead: 0, cacheWrite: 0 } }), false, "duplicate usage entry is not counted twice");
const usageSnapshot = aiUsageQuery(usage.path);

const networkDir = path.join(fixtureRoot, "network");
const rulesFile = path.join(networkDir, "rules.json");
const networkRules = new NetworkRules(rulesFile);
const rules = networkRules.save({
	global: [{ host: "allowed.test", allow: true }, { host: "blocked.test", allow: false }],
	containers: { "fixture-container": [{ host: "container-only.test", allow: true }, { host: "blocked.test", allow: true }] },
});
assert.equal(decide(rules, "fixture-container", "allowed.test").allowed, true);
assert.equal(decide(rules, "fixture-container", "blocked.test").allowed, false);
assert.equal(decide(rules, "fixture-container", "container-only.test").allowed, true);
assert.equal(decide(rules, "other", "container-only.test").allowed, false);
fs.writeFileSync(path.join(networkDir, "rejections.jsonl"), JSON.stringify({ at: "2026-01-01T00:00:00.000Z", container: "fixture-container", target: "blocked.test", reason: "全局禁止规则命中", source: "global-deny" }) + "\n");
const networkSnapshot = readNetworkState({ rules: rulesFile, log: path.join(networkDir, "rejections.jsonl") });

const site = http.createServer((request, response) => {
	response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
	if (request.url === "/login") {
		response.end(`<title>fixture login</title><body><h1>Fixture login</h1><input id="name" aria-label="Name" placeholder="Name"><input id="pw" type="password" aria-label="Password"><button id="go">Sign in</button><script>document.getElementById("go").onclick=()=>{const v=document.getElementById("name").value;localStorage.setItem("aldera-fixture-user",v);document.body.innerHTML="<p>welcome "+v+"</p>"}</script></body>`);
	} else {
		response.end(`<title>fixture site</title><script>document.write('<p>'+(localStorage.getItem('aldera-fixture-user')?'member':'anon')+'</p>')</script>`);
	}
});
await new Promise<void>(resolve => site.listen(0, "127.0.0.1", resolve));
const sitePort = (site.address() as { port: number }).port;
const browser = new BrowserHost();
let browserSnapshot: Record<string, unknown> = { available: false };
try {
	const base = `http://127.0.0.1:${sitePort}/`;
	await browser.open("fixture-session-a", `${base}login`);
	let loginSnap = await browser.snapshot("fixture-session-a");
	const nameRef = (loginSnap.elements as Record<string, unknown>[] | undefined)?.find(element => element.label === "Name")?.ref as string | undefined;
	const passwordRef = (loginSnap.elements as Record<string, unknown>[] | undefined)?.find(element => element.type === "password")?.ref as string | undefined;
	assert.ok(nameRef && passwordRef, "fixture login fields found");
	assert.equal((loginSnap.elements as Record<string, unknown>[]).find(element => element.ref === passwordRef)?.value, undefined, "password value is masked");
	await browser.fill("fixture-session-a", nameRef, "fixture-user");
	loginSnap = await browser.snapshot("fixture-session-a");
	const goRef = (loginSnap.elements as Record<string, unknown>[]).find(element => element.text === "Sign in")?.ref as string | undefined;
	assert.ok(goRef, "fixture login button found");
	loginSnap = await browser.click("fixture-session-a", goRef);
	assert.match(String(loginSnap.text ?? ""), /welcome fixture-user/);
	await browser.open("fixture-session-b", base);
	const otherSnap = await browser.snapshot("fixture-session-b");
	assert.match(String(otherSnap.text ?? ""), /member/, "fictional login is shared via the isolated profile");
	browserSnapshot = {
		available: true, loginUser: "fixture-user", loginSucceeded: true, sharedAcrossSessions: true,
		sessionTabs: { a: browser.list("fixture-session-a").length, b: browser.list("fixture-session-b").length },
		passwordMasked: true,
	};
	await browser.shutdown();
	const restarted = new BrowserHost();
	try {
		await restarted.open("fixture-session-c", base);
		const after = await restarted.snapshot("fixture-session-c");
		assert.match(String(after.text ?? ""), /member/, "fictional login persists after browser restart");
		browserSnapshot.restartPersisted = true;
		browserSnapshot.sessionTabsAfterRestart = restarted.list("fixture-session-a").length;
	} finally {
		await restarted.shutdown().catch(() => undefined);
	}
} catch (error) {
	await browser.shutdown().catch(() => undefined);
	browserSnapshot = { available: false, reason: error instanceof Error ? error.message : String(error) };
} finally {
	await new Promise<void>(resolve => site.close(() => resolve()));
}

const summary = {
	schema: 1,
	baselineCommit: "7c8bae7d",
	isolated: true,
	syntheticOnly: true,
	session: {
		sessionFile: path.relative(fixtureRoot, sessionFile),
		sessionId: manager.getSessionId(),
		entries: manager.getEntries().length,
		roles: manager.getEntries().map(entry => entry.type === "message" ? entry.message.role : entry.type),
		unresolvedPermissionsBeforeAttach: unresolvedBeforeAttach.length,
		expiredUnresolvedAfterAttach: unresolvedPermissions(manager.getEntries() as never).length,
	},
	tasks: {
		mode: taskSnapshot.mode,
		project: taskSnapshot.project.map(row => ({ id: row.id, text: row.text, status: row.status })),
		steps: taskSnapshot.steps.map(row => ({ text: row.text, status: row.status })),
	},
	queue: { pending: queueSnapshot.steering.length + queueSnapshot.followUp.length, snapshot: queueSnapshot },
	generation: { pendingBeforeAbort: generationPending.length, pendingAfterAbort: journal.pending().length },
	terminal: { id: terminalId, commandState: (terminalInfo?.command as Record<string, unknown> | undefined)?.state, outputLine: "fixture-terminal-42" },
	lab: { batches: labSnapshot.batches.length, attempts: labSnapshot.batches[0]?.attempts.length ?? 0, storage: labSnapshot.storage },
	usage: { knownTotal: usageSnapshot.totalKnown, unknown: usageSnapshot.unknown, records: usageSnapshot.records.total },
	network: { decisions: { allowed: true, blocked: false, containerOnly: true }, conflicts: networkSnapshot.conflicts.length, rejections: networkSnapshot.rejections.length },
	browser: browserSnapshot,
};
fs.writeFileSync(path.join(fixtureRoot, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`, { mode: 0o644 });
console.log(JSON.stringify({ fixtureRoot, summary }, null, 2));
session.dispose();
