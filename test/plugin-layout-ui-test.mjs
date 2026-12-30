// Manual Chromium smoke at phone portrait/landscape, tablet and desktop: overflow, send button, plugin modal, back and offline stability.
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
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "plugin-layout-"));
const home = path.join(scratch, "home"), agent = path.join(scratch, "agent"), cwd = path.join(scratch, "work");
const shots = path.join(workspace, "uploads/plugin-layout");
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
const pluginService = http.createServer((req, res) => res.writeHead(req.url === "/health" || req.url === "/healthz" ? 200 : 404).end());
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
    assert.equal(res.status, 200, await res.text());
  };
  await post({ action: "install", filename: "clock.json", data: bundle.toString("base64") });
  await post({ action: "connect", id: "clock", transport: "http", origin: `http://127.0.0.1:${pluginService.address().port}`, token: "fixture-plugin-token" });
  for (const slot of slots) await post({ action: "grant-entry", id: "clock", entry: `slot-${slot}`, approved: [] });
  browser = await chromium.launch({ executablePath: chrome, args: ["--no-sandbox"] });
  const tiers = [["phone-portrait-320", 320, 680], ["phone-portrait-390", 390, 820], ["phone-landscape-844", 844, 390], ["tablet-768", 768, 1024], ["desktop-1440", 1440, 900], ["wide-1920", 1920, 1080]];
  for (const [name, width, height] of tiers) {
    const page = await browser.newPage({ viewport: { width, height } });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const chatUrl = `${base}/?token=${token}#/chat?cwd=${encodeURIComponent(cwd)}&session=${encodeURIComponent(sessionFile)}`;
    await page.goto(chatUrl, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#chat-menu", { timeout: 20000 });
    let overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, `${name}: chat horizontal overflow ${overflow}`);
    const send = await page.locator("#btn-send").boundingBox();
    assert.ok(send && send.width >= 30 && send.height >= 30 && send.x >= 0 && send.x + send.width <= width + 0.5 && send.y + send.height <= height + 0.5, `${name}: send button not reachable ${JSON.stringify(send)}`);
    await page.locator("#chat-input").fill("x");
    assert.equal(await page.locator("#btn-send").isDisabled(), false, `${name}: send stays enabled with a draft`);
    await page.locator("#chat-input").fill("");
    let composerButton = page.getByRole("button", { name: "Clock composer" });
    let before = 0;
    if (width <= 360) {
      assert.equal(await composerButton.isVisible(), false, `${name}: narrow toolbar folds plugin shortcut into plus`);
      await page.locator("#btn-attach").click();
      composerButton = page.getByRole("button", { name: "Clock composer" });
      await composerButton.waitFor({ state: "visible" });
    } else {
      await composerButton.waitFor({ state: "visible" });
      before = (await composerButton.boundingBox()).x;
    }
    await page.screenshot({ path: path.join(shots, `${name}-chat.png`) });
    await composerButton.click();
    const modal = page.getByRole("dialog", { name: "Clock composer" });
    await modal.waitFor();
    const box = await modal.boundingBox();
    assert.ok(box && box.width <= width + 1 && box.height <= height + 1, `${name}: plugin modal out of viewport`);
    await page.keyboard.press("Escape");
    await modal.waitFor({ state: "detached" });
    await page.goto(`${base}/?token=${token}#/plugins`);
    const row = page.locator(".plugins-screen").getByRole("button", { name: /Clock/ });
    await row.waitFor();
    await row.click();
    const detail = page.getByRole("dialog", { name: "插件 Clock" });
    await detail.waitFor();
    const detailBox = await detail.boundingBox();
    assert.ok(detailBox && detailBox.width <= width + 1 && detailBox.height <= height + 1, `${name}: plugin detail out of viewport`);
    overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, `${name}: plugin center horizontal overflow ${overflow}`);
    await page.screenshot({ path: path.join(shots, `${name}-plugins.png`) });
    await page.keyboard.press("Escape");
    await detail.waitFor({ state: "detached" });
    if (name === "phone-portrait-390") {
      await page.getByRole("button", { name: "返回主页" }).click();
      await page.waitForFunction(() => location.hash.startsWith("#/home"));
      await page.goto(chatUrl);
      await page.getByRole("button", { name: "Clock composer" }).waitFor();
      const left = (await page.getByRole("button", { name: "Clock composer" }).boundingBox()).x;
      await page.context().setOffline(true);
      await sleep(350);
      assert.equal(await page.getByRole("button", { name: "Clock composer" }).isVisible(), true, "brief disconnect keeps toolbar icons");
      const offlineLeft = (await page.getByRole("button", { name: "Clock composer" }).boundingBox()).x;
      assert.ok(Math.abs(offlineLeft - left) <= 1, "brief disconnect must not shift toolbar");
      await page.context().setOffline(false);
      await sleep(450);
      assert.equal(await page.getByRole("button", { name: "Clock composer" }).isVisible(), true);
    }
    assert.deepEqual(errors, [], `${name}: page errors`);
    await page.close();
  }
  await post({ action: "disable", id: "clock" });
  const filename = "browser.plugin.json";
  const data = fs.readFileSync(path.join(workspace, "apps/browser-gateway/aldera", filename), "base64");
  await post({ action: "install", filename, data });
  await post({ action: "connect", id: "browser", transport: "http", origin: `http://127.0.0.1:${pluginService.address().port}`, token: "fixture-plugin-token" });
  await post({ action: "grant-entry", id: "browser", entry: "browser", approved: ["network:request"] });
  const phone = await browser.newPage();
  phone.setDefaultTimeout(5000);
  const chat = `${base}/?token=${token}#/chat?cwd=${encodeURIComponent(cwd)}&session=${encodeURIComponent(sessionFile)}`;
  await phone.goto(chat);
  const globe = phone.locator('.composer-tools button[aria-label="浏览器"]');
  await globe.waitFor({ state: "attached" });
  for (const width of [390, 360, 320, 412, 768, 1440]) {
    await phone.setViewportSize({ width, height: 820 });
    assert.ok(await globe.locator('svg circle').isVisible(), `${width}: globe hidden`);
    const tools = phone.locator('.composer-tools');
    assert.ok(await tools.evaluate(row => row.scrollWidth <= row.clientWidth), `${width}: toolbar overflow`);
    await tools.screenshot({ path: path.join(shots, `globe-${width}.png`) });
    await globe.click();
    await phone.frameLocator('.plugin-browser-frame').locator('#close').click();
    await phone.locator('#browser-modal').waitFor({ state: 'detached' });
    console.log(`PASS ${width}: toolbar globe, open and close browser iframe`);
  }
  for (const pref of ['plus', 'hidden']) {
    await phone.evaluate(key => localStorage.setItem('pi-plugin-entry-layout', JSON.stringify({ prefs: { 'browser.browser': { [key]: true } } })), pref);
    await phone.setViewportSize({ width: 360, height: 820 });
    await phone.reload();
    await phone.locator('#btn-attach').click();
    await phone.getByText('浏览设备文件').waitFor();
    if (pref === 'plus') await phone.getByRole('button', { name: '浏览器' }).waitFor();
    assert.equal(await globe.count(), 0);
    assert.equal(await phone.getByRole('button', { name: '浏览器' }).count(), pref === 'plus' ? 1 : 0);
  }
  await phone.close();
  console.log('PASS manual tray and hide preferences');
  console.log("PASS Chromium layout smoke at 320/390/844 landscape/768/1440/1920: send reachable, no overflow, modal/back, offline stable");
} finally {
  await browser?.close();
  worker.kill("SIGTERM");
  pluginService.close();
  fs.rmSync(scratch, { recursive: true, force: true });
}
