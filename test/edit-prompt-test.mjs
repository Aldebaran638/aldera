// Real host + fake model: editing a user message branches from its parent, keeps old branch in JSONL,
// preserves attachments, and regenerates a reply on the new branch.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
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
const root = await mkdtemp(path.join(os.tmpdir(), "pi-edit-message-"));
const home = path.join(root, "home");
const agent = path.join(root, "agent");
const cwd = path.join(root, "work");
const token = "isolated-edit-message-fixture";
for (const dir of [home, agent, cwd, path.join(home, ".pi-mobile")]) await mkdir(dir, { recursive: true });
await writeFile(path.join(home, ".pi-mobile/token"), token);
const model = http.createServer(async (req, res) => {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  let prompt = "";
  try {
    const body = JSON.parse(raw);
    const last = [...(body.messages ?? [])].reverse().find(message => message.role === "user");
    const content = last?.content;
    prompt = typeof content === "string" ? content : (content ?? []).map(part => part.type === "text" ? part.text : "").join("\n");
  } catch { /* keep empty */ }
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  const emit = (delta, finish) => res.write(`data: ${JSON.stringify({ id: "mock", object: "chat.completion.chunk", created: 1, model: "work", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
  const text = prompt.includes("带附件") ? "回复:带附件" : `回复:${prompt.replace(/\s+/g, " ").trim().slice(0, 80)}`;
  emit({ role: "assistant", content: text }, null);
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
  const frames = [];
  ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${token}`);
  ws.on("message", data => frames.push(JSON.parse(String(data))));
  const wait = async (fn, what = "condition") => { for (let i = 0; i < 1000; i++) { const value = fn(); if (value) return value; await sleep(30); } throw new Error(`timeout waiting for ${what}\n${log.slice(-600)}`); };
  await wait(() => frames.find(frame => frame.type === "hello"), "initial hello");
  ws.send(JSON.stringify({ type: "new-session", cwd, requestId: "new" }));
  const hello = await wait(() => frames.find(frame => frame.type === "hello" && frame.requestId === "new"), "new session hello");
  const file = hello.state.sessionFile;
  const prompt = async (text, files) => {
    frames.length = 0;
    ws.send(JSON.stringify({ type: "prompt", text, ...(files ? { files } : {}) }));
    await wait(() => frames.find(frame => frame.type === "event" && frame.event.type === "agent_settled"), `settled after ${text}`);
  };
  const edit = async (targetId, text) => {
    frames.length = 0;
    const response = await fetch(`${origin}/api/edit-message`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ sessionFile: file, targetId, text }),
    });
    const body = await response.json();
    return { status: response.status, body };
  };
  const entries = () => fs.readFileSync(file, "utf8").trim().split("\n").map(line => JSON.parse(line));
  const messageText = message => {
    const content = message?.content;
    return typeof content === "string" ? content : (content ?? []).map(part => part.type === "text" ? part.text : "").join("\n");
  };

  await prompt("第一句");
  await prompt("第二句");
  const before = entries();
  const oldUser = before.find(entry => entry.type === "message" && entry.message?.role === "user" && messageText(entry.message).includes("第二句"));
  assert.ok(oldUser, "original user entry exists");
  const parentBefore = before.find(entry => entry.id === oldUser.parentId);
  assert.equal(parentBefore?.message?.role, "assistant", "edited user message's parent is the assistant reply before it");
  assert.match(messageText(parentBefore.message), /回复:第一句/);

  const editResult = await edit(oldUser.id, "改过的第二句");
  assert.equal(editResult.status, 200, JSON.stringify(editResult.body));
  assert.equal(editResult.body.ok, true);
  const reset = await wait(() => frames.find(frame => frame.type === "branch-reset"), "branch-reset");
  await wait(() => frames.find(frame => frame.type === "event" && frame.event.type === "agent_settled"), "settled after edit");
  const resetItemText = JSON.stringify(reset.history);
  assert.ok(resetItemText.includes("第一句"), "reset history keeps earlier turn");
  assert.ok(!resetItemText.includes("改过的第二句") && !resetItemText.includes("第二句"), "reset history stops before the edited message");
  assert.ok(frames.findIndex(frame => frame.type === "branch-reset") < frames.findIndex(frame => frame.type === "event" && frame.event.type === "agent_settled"), "branch reset precedes regenerated turn");
  const liveUser = frames.find(frame => frame.type === "event" && frame.event.type === "message_end" && frame.event.message?.role === "user");
  assert.match(messageText(liveUser?.event?.message), /改过的第二句/, "edited user message is broadcast live");
  const liveAssistant = frames.findLast(frame => frame.type === "event" && frame.event.type === "message_end" && frame.event.message?.role === "assistant");
  assert.match(messageText(liveAssistant?.event?.message), /回复:改过的第二句/, "new reply responds to the edited text");

  const after = entries();
  const keptOld = after.find(entry => entry.id === oldUser.id);
  assert.ok(keptOld, "old user entry remains in JSONL");
  assert.match(messageText(keptOld.message), /第二句/);
  const newUser = after.find(entry => entry.type === "message" && entry.message?.role === "user" && messageText(entry.message).includes("改过的第二句"));
  assert.ok(newUser, "edited user entry appended");
  assert.notEqual(newUser.id, oldUser.id);
  assert.equal(newUser.parentId, oldUser.parentId, "new user message branches from the assistant reply before the edited message");
  assert.equal(liveUser?.event?.historyId, newUser.id, "live user message_end carries its historyId");
  const newAssistant = after.find(entry => entry.type === "message" && entry.message?.role === "assistant" && entry.parentId === newUser.id);
  assert.ok(newAssistant, "regenerated reply is a child of the edited message");
  assert.match(messageText(newAssistant.message), /回复:改过的第二句/);

  // Editing a message that fell off the active branch or an assistant message is refused.
  assert.equal((await edit(oldUser.id, "不应生效")).status, 409, "old-branch message is no longer editable");
  assert.equal((await edit(parentBefore.id, "不应生效")).status, 409, "assistant message is not editable");

  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const fileData = Buffer.from("note body", "utf8").toString("base64");
  await prompt("带附件原文", [{ name: "pic.png", mime: "image/png", isImage: true, data: png }, { name: "note.txt", mime: "text/plain", isImage: false, data: fileData }]);
  const withAttachment = entries().find(entry => entry.type === "message" && entry.message?.role === "user" && messageText(entry.message).includes("带附件原文"));
  assert.ok(withAttachment, "attachment message persisted");
  const attachmentEdit = await edit(withAttachment.id, "带附件改文");
  assert.equal(attachmentEdit.status, 200, JSON.stringify(attachmentEdit.body));
  await wait(() => frames.find(frame => frame.type === "branch-reset"), "branch-reset for attachment edit");
  await wait(() => frames.find(frame => frame.type === "event" && frame.event.type === "agent_settled"), "settled after attachment edit");
  const content = (newEntry => typeof newEntry.message.content === "string" ? [{ type: "text", text: newEntry.message.content }] : newEntry.message.content)(entries().find(entry => entry.type === "message" && entry.message?.role === "user" && messageText(entry.message).includes("带附件改文")) ?? {});
  assert.ok(content.some(block => block.type === "image" && block.data), "edited message keeps the original image block");
  assert.match(content.filter(block => block.type === "text").map(block => block.text).join("\n"), /uploads\/[^,\n]*note\.txt/, "edited message keeps the uploaded file reference");

  const unauth = await fetch(`${origin}/api/edit-message`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sessionFile: file, targetId: newUser.id, text: "x" }) });
  assert.equal(unauth.status, 401, "edit API requires auth");
  console.log("PASS edit message: branch parent, old branch kept, live reset/regeneration, attachments preserved");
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
