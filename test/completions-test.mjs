// Isolated host worker: /api/completions carries the session title and the latest assistant reply for the APK notification.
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
const model = http.createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  const text = replies[Math.min(turn++, replies.length - 1)];
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  const emit = (delta, finish) => res.write(`data: ${JSON.stringify({ id: "mock", object: "chat.completion.chunk", created: 1, model: "demo", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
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
  const pump = (async () => {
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
  const waitLine = async test => { for (let i = 0; i < 400; i++) { const found = lines.find(test); if (found) return found; await sleep(30); } throw new Error(`timeout waiting for completion line: ${log.slice(-400)}`); };
  await waitLine(line => typeof line.connectedAt === "number");

  const frames = [];
  ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${token}`);
  ws.on("message", data => frames.push(JSON.parse(String(data))));
  await sleep(150);
  ws.send(JSON.stringify({ type: "new-session", cwd, requestId: "new" }));
  const waitFrame = async fn => { for (let i = 0; i < 800; i++) { const found = frames.find(fn); if (found) return found; await sleep(30); } throw new Error(`timeout waiting for ws frame: ${log.slice(-400)}`); };
  await waitFrame(frame => frame.type === "hello" && frame.requestId === "new");

  ws.send(JSON.stringify({ type: "prompt", text: "第一次提问" }));
  const first = await waitLine(line => line.title === "第一次提问");
  assert.equal(first.reply, replies[0]);

  frames.length = 0;
  ws.send(JSON.stringify({ type: "prompt", text: "第二次提问" }));
  const second = await waitLine(line => line.title === "第一次提问" && line.reply === replies[1]);
  assert.equal(second.sessionFile, first.sessionFile);
  console.log("PASS completions stream carries session title and latest reply excerpt");
} finally {
  abort.abort();
  if (ws) ws.close();
  model.close();
  if (child.exitCode === null && !child.signalCode) { child.kill(); await once(child, "exit").catch(() => {}); }
  fs.rmSync(root, { recursive: true, force: true });
}
