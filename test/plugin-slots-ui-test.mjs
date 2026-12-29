// Real Chromium with approved plugin entries rendered by host slots: composer, plus, apps, settings, inbox and completion notice.
const playwrightPath = process.env.PLAYWRIGHT_CORE ?? "/home/aldebaran/workspace/multi-user-browser/node_modules/playwright-core/index.mjs";
const { chromium } = await import(playwrightPath);
const { SessionManager } = await import("../server/agent/pi.mts");
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const chrome = process.env.CHROME_BIN ?? path.join(os.homedir(), ".cache/ms-playwright/chromium-1234/chrome-linux64/chrome");
const workspace = path.resolve(import.meta.dirname, "..");
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "plugin-slots-"));
const home = path.join(scratch, "home"), agent = path.join(scratch, "agent"), cwd = path.join(scratch, "work");
const shots = path.join(workspace, "uploads/plugin-slots");
for (const dir of [home, agent, cwd, shots]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(agent, "models.json"), JSON.stringify({ providers: { stub: { baseUrl: "http://127.0.0.1:1/v1", api: "openai-completions", apiKey: "stub", models: [{ id: "local" }] } } }));
fs.writeFileSync(path.join(agent, "settings.json"), JSON.stringify({ defaultProvider: "stub", defaultModel: "local" }));
const manager = SessionManager.create(cwd, path.join(agent, "sessions"));
manager.appendMessage({ role: "user", content: "起点", timestamp: Date.now() });
const sessionFile = manager.getSessionFile();
const slots = ["apps", "composer", "plus", "settings", "inbox", "notification"];
const manifest = { id: "clock", publisher: "example", name: "Clock", version: "1.0.0", protocol: { min: 1, max: 1 }, dependencies: [],
  service: { kind: "service", mode: "external", transport: "http", runtime: "remote", realtime: false, credentialRef: "clock-token", health: "/health" },
  data: { version: 1 }, permissions: [], tools: [{ id: "now", description: "Read time", effect: "read", permissions: [] }],
  entries: slots.map(slot => ({ id: `slot-${slot}`, title: `Clock ${slot}`, slot, page: "ui/clock.html", permissions: [] })) };
const bundle = Buffer.from(JSON.stringify([["plugin.json", JSON.stringify(manifest)], ["ui/clock.html", "<p id=plugin-page>Clock fixture</p>"]]));
execFileSync(process.execPath, [path.join(workspace, "frontend/node_modules/vite/bin/vite.js"), "build", "--outDir", path.join(scratch, "web"), "--emptyOutDir", "--logLevel", "warn"], { cwd: path.join(workspace, "frontend") });
const probe = http.createServer().listen(0, "127.0.0.1");
await once(probe, "listening");
const port = probe.address().port;
await new Promise(resolve => probe.close(resolve));
const pluginService = http.createServer((req, res) => res.writeHead(req.url === "/health" ? 200 : 404).end());
pluginService.listen(0, "127.0.0.1");
await once(pluginService, "listening");
const worker = spawn(process.execPath, [path.join(workspace, "server/server.mts")], {
  env: { HOME: home, PATH: process.env.PATH, PI_CODING_AGENT_DIR: agent, PI_MOBILE_PORT: String(port), PI_MOBILE_HOST: "127.0.0.1", PI_MOBILE_RELEASE_WEB: path.join(scratch, "web"), PI_MOBILE_WORKSPACE: workspace },
});
let log = "";
worker.stdout.on("data", chunk => { log += chunk; });
worker.stderr.on("data", chunk => { log += chunk; });
let browser;
try {
  for (let i = 0; i < 120 && !log.includes("local:"); i++) await sleep(200);
  assert.ok(log.includes("local:"), `worker did not start: ${log.slice(-400)}`);
  const token = fs.readFileSync(path.join(home, ".pi-mobile/token"), "utf8").trim();
  const base = `http://127.0.0.1:${port}`;
  const post = async body => {
    const res = await fetch(`${base}/api/apps/plugins/action`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const json = await res.json();
    assert.equal(res.status, 200, JSON.stringify(json));
    return json;
  };
  await post({ action: "install", filename: "clock.json", data: bundle.toString("base64") });
  await post({ action: "connect", id: "clock", transport: "http", origin: `http://127.0.0.1:${pluginService.address().port}`, token: "fixture-plugin-token" });
  for (const slot of slots) await post({ action: "grant-entry", id: "clock", entry: `slot-${slot}`, approved: [] });
  browser = await chromium.launch({ executablePath: chrome, args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 390, height: 820 } });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const chat = `${base}/?token=${token}#/chat?cwd=${encodeURIComponent(cwd)}&session=${encodeURIComponent(sessionFile)}`;
  await page.goto(chat, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#chat-menu", { timeout: 20000 });
  const composer = page.getByRole("button", { name: "Clock composer" });
  await composer.waitFor();
  assert.equal(await composer.locator("svg.ic").count(), 1);
  await page.locator("#btn-attach").click();
  await page.getByRole("button", { name: "Clock plus" }).waitFor();
  await page.screenshot({ path: path.join(shots, "composer-plus-390.png") });
  await page.locator("#btn-attach").click();
  await page.locator("#chat-menu").click();
  await page.getByRole("button", { name: /会话待办/ }).click();
  const inbox = page.getByRole("dialog", { name: "会话待办" });
  await inbox.getByText("插件", { exact: true }).waitFor();
  await inbox.getByText("完成通知", { exact: true }).waitFor();
  assert.equal(await inbox.getByRole("button", { name: "Clock inbox" }).count(), 1);
  assert.equal(await inbox.getByRole("button", { name: "Clock notification" }).count(), 1);
  await inbox.getByText("后台问题 · 0").waitFor();
  await page.screenshot({ path: path.join(shots, "inbox-390.png") });
  await inbox.getByRole("button", { name: "关闭待办" }).click();
  await page.getByRole("button", { name: "Clock composer" }).click();
  const frame = page.getByRole("dialog", { name: "Clock composer" });
  await frame.getByText("Clock composer · clock").waitFor();
  await frame.locator("iframe").waitFor();
  await frame.getByRole("button", { name: "关闭插件" }).click();
  await frame.waitFor({ state: "detached" });
  await page.goto(`${base}/?token=${token}#/settings`);
  await page.getByRole("button", { name: "Clock settings" }).waitFor();
  await page.screenshot({ path: path.join(shots, "settings-390.png") });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${base}/?token=${token}#/home`);
  await page.waitForSelector(".sidebar-section-toggle", { timeout: 20000 });
  await page.evaluate(() => {
    const head = [...document.querySelectorAll(".sidebar-section-toggle")].find(item => (item.textContent ?? "").includes("应用"));
    if (head) head.click();
  });
  await page.getByRole("button", { name: "Clock apps" }).waitFor();
  await page.screenshot({ path: path.join(shots, "apps-1280.png") });
  assert.deepEqual(errors, []);
  console.log("PASS Chromium plugin slots: composer, plus, apps, settings, inbox, completion notification");
} finally {
  await browser?.close();
  worker.kill("SIGTERM");
  pluginService.close();
  fs.rmSync(scratch, { recursive: true, force: true });
}
