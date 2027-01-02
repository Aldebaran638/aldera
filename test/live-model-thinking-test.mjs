// Real host + fake model: switching model or thinking level broadcasts the appended
// transcript entries immediately, so viewers update without reopening the session.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { WebSocket } from "ws";

const workspace = path.resolve(import.meta.dirname, "..");
const reservation = net.createServer();
await new Promise((resolve, reject) => reservation.once("error", reject).listen(0, "127.0.0.1", resolve));
const port = reservation.address().port;
await new Promise(resolve => reservation.close(resolve));
const origin = `http://127.0.0.1:${port}`;
const root = await mkdtemp(path.join(os.tmpdir(), "pi-live-selection-"));
const home = path.join(root, "home");
const agent = path.join(root, "agent");
const cwd = path.join(root, "work");
const token = "isolated-live-selection-fixture";
for (const dir of [home, agent, cwd, path.join(home, ".pi-mobile")]) await mkdir(dir, { recursive: true });
await writeFile(path.join(home, ".pi-mobile/token"), token);
const model = http.createServer(async (req, res) => {
  for await (const _chunk of req) { /* drain */ }
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  const emit = (delta, finish) => res.write(`data: ${JSON.stringify({ id: "mock", object: "chat.completion.chunk", created: 1, model: "work", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
  emit({ role: "assistant", content: "ok" }, null);
  emit({}, "stop");
  res.end("data: [DONE]\n\n");
});
await new Promise(resolve => model.listen(0, "127.0.0.1", resolve));
const thinkingLevelMap = { off: "off", minimal: "low", low: "low", medium: "medium", high: "high" };
const baseModel = { name: "", input: ["text"], reasoning: true, thinkingLevelMap, contextWindow: 65536, maxTokens: 4096 };
await writeFile(path.join(agent, "models.json"), JSON.stringify({ providers: { mock: {
  api: "openai-completions", baseUrl: `http://127.0.0.1:${model.address().port}/v1`, apiKey: "mock",
  models: [{ ...baseModel, id: "work", name: "work" }, { ...baseModel, id: "alt", name: "alt" }],
} } }));
await writeFile(path.join(agent, "settings.json"), JSON.stringify({ defaultProvider: "mock", defaultModel: "work", defaultThinkingLevel: "medium" }));
const child = spawn(process.execPath, [path.join(workspace, "server/server.mts")], {
  env: { HOME: home, PATH: process.env.PATH, PI_CODING_AGENT_DIR: agent, PI_MOBILE_PORT: String(port), PI_MOBILE_HOST: "127.0.0.1", PI_MOBILE_WORKSPACE: workspace, PI_MOBILE_WEB: "react", PI_OFFLINE: "1" },
  stdio: ["ignore", "pipe", "pipe"],
});
let log = "";
for (const stream of [child.stdout, child.stderr]) stream.on("data", chunk => { log += String(chunk); });
let ws;
try {
  let ready = false;
  for (let i = 0; i < 300 && !ready; i++) {
    const response = await fetch(`${origin}/api/state`).catch(() => undefined);
    ready = response?.status === 401 || response?.status === 200;
    if (!ready) await sleep(150);
  }
  assert.ok(ready, `worker did not start: ${log.slice(-400)}`);
  const frames = [];
  ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${token}`);
  ws.on("message", data => frames.push(JSON.parse(String(data))));
  const wait = async (fn, label) => { for (let i = 0; i < 800; i++) { const value = fn(); if (value) return value; await sleep(30); } throw new Error(`timeout: ${label}\n${log.slice(-400)}`); };
  await wait(() => frames.find(frame => frame.type === "hello"), "initial hello");
  ws.send(JSON.stringify({ type: "new-session", cwd, requestId: "new" }));
  const hello = await wait(() => frames.find(frame => frame.type === "hello" && frame.requestId === "new"), "new session");
  const file = hello.state.sessionFile;
  assert.equal(hello.state.model.provider, "mock");
  assert.equal(hello.state.model.id, "work");
  frames.length = 0;
  ws.send(JSON.stringify({ type: "prompt", text: "初始化会话" }));
  await wait(() => frames.find(frame => frame.type === "event" && frame.sessionFile === file && frame.event.type === "agent_settled"), "first turn");
  const targetLevel = hello.state.thinkingLevel === "high" ? "low" : "high";
  frames.length = 0;
  ws.send(JSON.stringify({ type: "thinking", level: targetLevel }));
  const thinking = await wait(() => frames.find(frame => frame.type === "event" && frame.sessionFile === file
    && frame.event.type === "entry_appended" && frame.event.entry?.type === "thinking_level_change"
    && frame.event.entry.thinkingLevel === targetLevel), "thinking entry");
  assert.ok(thinking.event.entry.id, "thinking entry carries persisted id");
  frames.length = 0;
  ws.send(JSON.stringify({ type: "model", provider: "mock", id: "alt" }));
  const modelEntry = await wait(() => frames.find(frame => frame.type === "event" && frame.sessionFile === file
    && frame.event.type === "entry_appended" && frame.event.entry?.type === "model_change"
    && frame.event.entry.provider === "mock" && frame.event.entry.modelId === "alt"), "model entry");
  assert.ok(modelEntry.event.entry.id, "model entry carries persisted id");
  const lines = (await readFile(file, "utf8")).trim().split("\n").map(line => JSON.parse(line));
  const persistedIds = new Set(lines.map(entry => entry.id));
  assert.ok(persistedIds.has(thinking.event.entry.id), "thinking entry persisted");
  assert.ok(persistedIds.has(modelEntry.event.entry.id), "model entry persisted");
  assert.equal(frames.some(frame => frame.type === "error"), false, `unexpected error: ${JSON.stringify(frames.filter(f => f.type === "error"))}`);
  console.log("PASS live model/thinking entries: broadcast immediately with persisted ids");
} finally {
  ws?.close();
  child.kill("SIGTERM");
  await Promise.race([new Promise(resolve => child.once("exit", resolve)), sleep(3000)]);
  if (child.exitCode === null) child.kill("SIGKILL");
  model.closeAllConnections?.();
  model.close();
  await rm(root, { recursive: true, force: true });
}
process.exit(0);
