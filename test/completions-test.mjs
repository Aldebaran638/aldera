// Isolated host worker: /api/completions carries the session title and latest reply excerpt for the APK notification,
// and only fires when the session really stops (not while a task run continues with another round).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { WebSocket } from "ws";

const workspace = path.resolve(import.meta.dirname, "..");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "pi-completions-"));
const home = path.join(root, "home");
const agent = path.join(root, "agent");
const cwd = path.join(root, "work");
for (const dir of [home, path.join(home, ".pi-mobile"), agent, cwd]) fs.mkdirSync(dir, { recursive: true });
const token = "completions-fixture-token";
fs.writeFileSync(path.join(home, ".pi-mobile/token"), token);

const replies = ["第一段：问题来自时区设置。第二句说明修复方式。", "更新后的最终回复内容在这里。"];
let turn = 0;
let taskScript = null;
const model = http.createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  const request = JSON.parse(body);
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  const emit = (delta, finish) => res.write(`data: ${JSON.stringify({ id: "mock", object: "chat.completion.chunk", created: 1, model: "demo", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
  if (taskScript) {
    let step = taskScript.shift() ?? "Unexpected invocation";
    if (typeof step === "object") {
      const target = [...request.messages].reverse().map(m => JSON.stringify(m)).join("\n").match(/任务 · ([A-Z]\d+)/)?.[1];
      step = target ? { action: "tasks.update", input: { id: target, status: "done", result: "done", next: "nothing left" } } : { action: "tasks.update", input: {} };
      emit({ role: "assistant", tool_calls: [{ index: 0, id: `call_${turn}`, type: "function", function: { name: "tool_use", arguments: JSON.stringify(step) } }] }, null);
      emit({}, "tool_calls");
    } else {
      emit({ role: "assistant", content: step }, null);
      emit({}, "stop");
    }
    res.end("data: [DONE]\n\n");
    return;
  }
  const text = replies[Math.min(turn++, replies.length - 1)];
  emit({ role: "assistant", content: text }, null);
  emit({}, "stop");
  res.end("data: [DONE]\n\n");
});
model.listen(0, "127.0.0.1");
await once(model, "listening");
fs.writeFileSync(path.join(agent, "models.json"), JSON.stringify({ providers: { mock: { api: "openai-completions", baseUrl: `http://127.0.0.1:${model.address().port}/v1`, apiKey: "mock", models: [{ id: "demo", name: "Demo", input: ["text"], contextWindow: 65536, maxTokens: 4096 }] } } }));
fs.writeFileSync(path.join(agent, "settings.json"), JSON.stringify({ defaultProvider: "mock", defaultModel: "demo" }));

const port = await new Promise(resolve => { const probe = net.createServer(); probe.listen(0, "127.0.0.1", () => { const p = probe.address().port; probe.close(() => resolve(p)); }); });
const child = spawn(process.execPath, [path.join(workspace, "server/server.mts")], {
  env: { HOME: home, PATH: process.env.PATH, PI_CODING_AGENT_DIR: agent, PI_MOBILE_PORT: String(port), PI_MOBILE_HOST: "127.0.0.1", PI_MOBILE_WORKSPACE: workspace, PI_MOBILE_RELEASE_WEB: path.join(workspace, "frontend/dist"), PI_OFFLINE: "1" },
  stdio: ["ignore", "pipe", "pipe"],
});
let log = "";
for (const stream of [child.stdout, child.stderr]) stream.on("data", chunk => { log += String(chunk); });
let ws;
const abort = new AbortController();
try {
  let ready = false;
  for (let i = 0; i < 300 && !ready; i++) { const r = await fetch(`http://127.0.0.1:${port}/api/state`, { signal: AbortSignal.timeout(2000) }).catch(() => undefined); ready = r?.status === 401 || r?.status === 200; if (!ready) await sleep(150); }
  assert.ok(ready, `worker did not start: ${log.slice(-400)}`);
  const stream = await fetch(`http://127.0.0.1:${port}/api/completions`, { headers: { Authorization: `Bearer ${token}` }, signal: abort.signal });
  assert.equal(stream.status, 200);
  const reader = stream.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const lines = [];
  (async () => {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      buffer += decoder.decode(value, { stream: true });
      let index;
      while ((index = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, index).trim();
        buffer = buffer.slice(index + 1);
        if (line) lines.push(JSON.parse(line));
      }
    }
  })().catch(() => {});
  const waitLine = async test => { for (let i = 0; i < 600; i++) { const found = lines.find(test); if (found) return found; await sleep(30); } throw new Error(`timeout waiting for completion line: ${log.slice(-400)}`); };
  await waitLine(line => typeof line.connectedAt === "number");

  const frames = [];
  ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${token}`);
  ws.on("message", data => frames.push(JSON.parse(String(data))));
  await sleep(150);
  ws.send(JSON.stringify({ type: "new-session", cwd, requestId: "new" }));
  const waitFrame = async fn => { for (let i = 0; i < 800; i++) { const found = frames.find(fn); if (found) return found; await sleep(30); } throw new Error(`timeout waiting for ws frame: ${log.slice(-400)}`); };
  const hello = await waitFrame(frame => frame.type === "hello" && frame.requestId === "new");
  const file = hello.state.sessionFile;
  ws.send(JSON.stringify({ type: "permission-mode", mode: "allow" }));

  ws.send(JSON.stringify({ type: "prompt", text: "第一次提问" }));
  const first = await waitLine(line => line.title === "第一次提问");
  assert.equal(first.reply, replies[0]);
  assert.equal(first.cwd, cwd, "completion carries the session cwd for notification routing");

  frames.length = 0;
  ws.send(JSON.stringify({ type: "prompt", text: "第二次提问" }));
  const second = await waitLine(line => line.title === "第一次提问" && line.reply === replies[1]);
  assert.equal(second.sessionFile, first.sessionFile);
  console.log("PASS completions stream carries session title and latest reply excerpt");

  // Task mode: the first round makes no progress and the run nudges another turn (no notice); the next round
  // finishes the only task and stops for real (one notice with that round's reply).
  ws.send(JSON.stringify({ type: "task-edit", sessionFile: file, requestId: "add", revision: hello.board.revision, edit: { list: "project", change: { kind: "add", text: "demo task" } } }));
  const added = await waitFrame(frame => frame.type === "task-result" && frame.requestId === "add");
  assert.ifError(added.error);
  ws.send(JSON.stringify({ type: "task-mode", sessionFile: file, enabled: true }));
  await sleep(300);
  const latestRevision = [...frames].reverse().find(frame => frame.board?.revision)?.board.revision ?? added.board.revision;
  taskScript = ["正在处理中", {}, "任务已全部完成"];
  const before = lines.length;
  ws.send(JSON.stringify({ type: "task-edit", sessionFile: file, requestId: "start", revision: latestRevision, edit: { list: "project", change: { kind: "start" } } }));
  const started = await waitFrame(frame => frame.type === "task-result" && frame.requestId === "start");
  assert.ifError(started.error);
  const done = await waitLine(line => line.reply === "任务已全部完成");
  await sleep(700);
  const fresh = lines.slice(before).filter(line => typeof line.at === "number");
  assert.equal(fresh.length, 1, "only the final stop produces a completion line");
  assert.equal(done.title, "第一次提问");
  assert.equal(fresh[0], done);
  assert.ok(!fresh.some(line => line.reply.includes("正在处理中")), "continuing task rounds do not notify");
  console.log("PASS task-mode continuation rounds do not notify; finished run notifies once");
} finally {
  abort.abort();
  if (ws) ws.close();
  model.close();
  if (child.exitCode === null && !child.signalCode) { child.kill(); await once(child, "exit").catch(() => {}); }
  fs.rmSync(root, { recursive: true, force: true });
}
