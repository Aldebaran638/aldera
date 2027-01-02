// Real host + fake model: /api/input-history returns the session's sent prompts in order, auth required.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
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
const root = await mkdtemp(path.join(os.tmpdir(), "pi-input-history-"));
const home = path.join(root, "home");
const agent = path.join(root, "agent");
const cwd = path.join(root, "work");
const token = "isolated-input-history-fixture";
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
await writeFile(path.join(agent, "models.json"), JSON.stringify({ providers: { mock: { api: "openai-completions", baseUrl: `http://127.0.0.1:${model.address().port}/v1`, apiKey: "mock", models: [{ id: "work", name: "work", input: ["text"], contextWindow: 65536, maxTokens: 4096 }] } } }));
await writeFile(path.join(agent, "settings.json"), JSON.stringify({ defaultProvider: "mock", defaultModel: "work" }));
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
  const unauth = await fetch(`${origin}/api/input-history?sessionFile=x`);
  assert.equal(unauth.status, 401, "input history requires authentication");
  const frames = [];
  ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${token}`);
  ws.on("message", data => frames.push(JSON.parse(String(data))));
  const wait = async (fn) => { for (let i = 0; i < 800; i++) { const value = fn(); if (value) return value; await sleep(30); } throw new Error(`timeout\n${log.slice(-400)}`); };
  await wait(() => frames.find(frame => frame.type === "hello"));
  ws.send(JSON.stringify({ type: "new-session", cwd, requestId: "new" }));
  const hello = await wait(() => frames.find(frame => frame.type === "hello" && frame.requestId === "new"));
  const file = hello.state.sessionFile;
  frames.length = 0;
  ws.send(JSON.stringify({ type: "prompt", text: "第一条历史问题" }));
  await wait(() => frames.find(frame => frame.type === "event" && frame.event.type === "agent_settled"));
  frames.length = 0;
  ws.send(JSON.stringify({ type: "prompt", text: "第二条历史问题" }));
  await wait(() => frames.find(frame => frame.type === "event" && frame.event.type === "agent_settled"));
  const url = `${origin}/api/input-history?sessionFile=${encodeURIComponent(file)}`;
  const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.entries, [{ text: "第一条历史问题", bang: 0 }, { text: "第二条历史问题", bang: 0 }]);
  const missing = await fetch(`${origin}/api/input-history?sessionFile=${encodeURIComponent(path.join(cwd, "missing.jsonl"))}`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(missing.status, 404);
  console.log("PASS input history API: auth, ordered sent prompts, closed session 404");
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
