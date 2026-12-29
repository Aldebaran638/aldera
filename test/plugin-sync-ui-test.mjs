// Two Chromium clients stay in sync when plugin grants and lifecycle change on the server.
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
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "plugin-sync-"));
const home = path.join(scratch, "home"), agent = path.join(scratch, "agent"), cwd = path.join(scratch, "work");
for (const dir of [home, agent, cwd]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(agent, "models.json"), JSON.stringify({ providers: { stub: { baseUrl: "http://127.0.0.1:1/v1", api: "openai-completions", apiKey: "stub", models: [{ id: "local" }] } } }));
fs.writeFileSync(path.join(agent, "settings.json"), JSON.stringify({ defaultProvider: "stub", defaultModel: "local" }));
const manager = SessionManager.create(cwd, path.join(agent, "sessions"));
manager.appendMessage({ role: "user", content: "起点", timestamp: Date.now() });
const sessionFile = manager.getSessionFile();
const manifest = { id: "clock", publisher: "example", name: "Clock", version: "1.0.0", protocol: { min: 1, max: 1 }, dependencies: [],
  service: { kind: "service", mode: "external", transport: "http", runtime: "remote", realtime: false, credentialRef: "clock-token", health: "/health" },
  data: { version: 1 }, permissions: [], tools: [{ id: "now", description: "Read time", effect: "read", permissions: [] }],
  entries: [{ id: "compose", title: "Clock composer", slot: "composer", page: "ui/clock.html", permissions: [] }] };
const bundle = Buffer.from(JSON.stringify([["plugin.json", JSON.stringify(manifest)], ["ui/clock.html", "<p>clock</p>"]]));
const bundleFile = path.join(scratch, "clock.json");
fs.writeFileSync(bundleFile, bundle);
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
  browser = await chromium.launch({ executablePath: chrome, args: ["--no-sandbox"] });
  const chat = await browser.newPage({ viewport: { width: 390, height: 820 } });
  const center = await browser.newPage({ viewport: { width: 390, height: 820 } });
  await chat.goto(`${base}/?token=${token}#/chat?cwd=${encodeURIComponent(cwd)}&session=${encodeURIComponent(sessionFile)}`);
  await chat.waitForSelector("#chat-menu", { timeout: 20000 });
  await center.goto(`${base}/?token=${token}#/plugins`);
  await center.locator(".plugin-list li button").first().waitFor();
  await center.locator(".plugin-list li button").first().click();
  let dialog = center.getByRole("dialog", { name: "插件 Clock" });
  await dialog.getByText("运行中").waitFor();
  assert.equal(await chat.getByRole("button", { name: "Clock composer" }).count(), 0);
  await dialog.getByRole("button", { name: "显示入口" }).click();
  await chat.getByRole("button", { name: "Clock composer" }).waitFor({ timeout: 8000 });
  await dialog.getByRole("button", { name: "撤下入口" }).click();
  await chat.getByRole("button", { name: "Clock composer" }).waitFor({ state: "detached", timeout: 8000 });
  await dialog.getByRole("button", { name: "显示入口" }).click();
  await chat.getByRole("button", { name: "Clock composer" }).waitFor({ timeout: 8000 });
  await dialog.getByRole("button", { name: "允许 AI 使用" }).click();
  await dialog.getByRole("button", { name: "撤销 AI 权限" }).waitFor();
  await dialog.getByRole("button", { name: "撤销 AI 权限" }).click();
  await dialog.getByRole("button", { name: "允许 AI 使用" }).waitFor();
  await dialog.getByRole("button", { name: "停用" }).click();
  await dialog.getByText("未启动").waitFor();
  await chat.getByRole("button", { name: "Clock composer" }).waitFor({ state: "detached", timeout: 8000 });
  await post({ action: "connect", id: "clock", transport: "http", origin: `http://127.0.0.1:${pluginService.address().port}`, token: "fixture-plugin-token" });
  await dialog.getByText("运行中").waitFor({ timeout: 8000 });
  assert.equal(await chat.getByRole("button", { name: "Clock composer" }).count(), 0, "re-enable does not restore revoked grants");
  await dialog.getByRole("button", { name: "显示入口" }).click();
  await chat.getByRole("button", { name: "Clock composer" }).waitFor({ timeout: 8000 });
  await dialog.getByRole("button", { name: "卸载并保留数据" }).click();
  await dialog.getByRole("button", { name: "确认卸载" }).click();
  await dialog.waitFor({ state: "detached" });
  await center.getByText("还没有插件。", { exact: false }).waitFor({ timeout: 8000 });
  await chat.getByRole("button", { name: "Clock composer" }).waitFor({ state: "detached", timeout: 8000 });
  assert.equal((await fetch(`http://127.0.0.1:${pluginService.address().port}/health`)).status, 200);
  await center.getByLabel("导入本地接入包").setInputFiles(bundleFile);
  await center.locator(".plugin-list li button").first().waitFor({ timeout: 8000 });
  await post({ action: "connect", id: "clock", transport: "http", origin: `http://127.0.0.1:${pluginService.address().port}`, token: "fixture-plugin-token" });
  await center.locator(".plugin-list li button").first().click();
  dialog = center.getByRole("dialog", { name: "插件 Clock" });
  await dialog.getByText("运行中").waitFor({ timeout: 8000 });
  await dialog.getByRole("button", { name: "显示入口" }).click();
  await chat.getByRole("button", { name: "Clock composer" }).waitFor({ timeout: 8000 });
  await center.context().setOffline(true);
  await center.evaluate(() => window.dispatchEvent(new Event("pi-plugins-changed")));
  await center.getByRole("alert").waitFor({ timeout: 8000 });
  assert.equal(await center.locator(".plugin-list li button").count() > 0, true, "error keeps known plugin row");
  assert.equal(await center.getByText("还没有插件。", { exact: false }).count(), 0, "network error is not an empty install list");
  await center.context().setOffline(false);
  if (await center.getByRole("button", { name: "重试" }).count()) await center.getByRole("button", { name: "重试" }).click();
  await center.getByRole("alert").waitFor({ state: "detached", timeout: 8000 });
  await center.locator(".plugin-list li button").first().waitFor();
  console.log("PASS two Chromium clients sync install, entry/tool grants and revokes, stop, uninstall and reinstall; offline error keeps rows");
} finally {
  await browser?.close();
  worker.kill("SIGTERM");
  pluginService.close();
  fs.rmSync(scratch, { recursive: true, force: true });
}
