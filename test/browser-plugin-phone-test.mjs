// Full phone UI against an isolated Mobile worker, browser gateway and local site.
import { createGateway, startMockSite } from '../apps/browser-gateway/test/helpers.ts';
import { SessionManager } from '../server/agent/pi.mts';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE ?? '/home/aldebaran/workspace/multi-user-browser/node_modules/playwright-core');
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
const shots = path.join(workspace, "uploads/browser-audit");
for (const dir of [home, agent, cwd, shots]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(agent, "models.json"), JSON.stringify({ providers: { stub: { baseUrl: "http://127.0.0.1:1/v1", api: "openai-completions", apiKey: "stub", models: [{ id: "local" }] } } }));
fs.writeFileSync(path.join(agent, "settings.json"), JSON.stringify({ defaultProvider: "stub", defaultModel: "local" }));
const manager = SessionManager.create(cwd, path.join(agent, "sessions"));
manager.appendMessage({ role: "user", content: "起点", timestamp: Date.now() });
const sessionFile = manager.getSessionFile();

execFileSync(process.execPath, [path.join(workspace, "frontend/node_modules/vite/bin/vite.js"), "build", "--outDir", path.join(scratch, "web"), "--emptyOutDir", "--logLevel", "warn"], { cwd: path.join(workspace, "frontend") });
const probe = http.createServer().listen(0, "127.0.0.1");
await once(probe, "listening");
const port = probe.address().port;
await new Promise(resolve => probe.close(resolve));

const gw = await createGateway();
const site = await startMockSite();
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

  const filename = "browser.plugin.json";
  const data = fs.readFileSync(path.join(workspace, "apps/browser-gateway/aldera", filename), "base64");
  await post({ action: "install", filename, data });
  await post({ action: "connect", id: "browser", transport: "http", origin: gw.base, token: gw.token });
  await post({ action: "grant-entry", id: "browser", entry: "browser", approved: ["network:request"] });

  browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] });
  const phone = await browser.newPage({ viewport: { width: 360, height: 800 }, hasTouch: true });
  phone.setDefaultTimeout(15000);
  const chat = `${base}/?token=${token}#/chat?cwd=${encodeURIComponent(cwd)}&session=${encodeURIComponent(sessionFile)}`;
  phone.on('websocket', socket => {
    socket.on('framesent', ({payload}) => {if(typeof payload==='string' && payload.startsWith('{"type":"browser-')) console.log('sent',JSON.parse(payload).type)});
    socket.on('framereceived', ({payload}) => {if(typeof payload==='string' && payload.startsWith('{"type":"browser-result"')) console.log('browser result',JSON.parse(payload).ok)});
  });
  await phone.goto(chat);
  const globe = phone.locator('.composer-tools button[aria-label="浏览器"]');
  await globe.waitFor({ state: "attached" });

  await globe.tap();
  const panel = phone.frameLocator('.plugin-browser-frame');
  const frame = panel.locator('#frame');
  await panel.getByText(/点右上角/).waitFor();
  assert.equal(await frame.isVisible(), false);
  for (const width of [320,360,390,412,768,1440]) {
    await phone.setViewportSize({width,height:800});
    await panel.locator('header').evaluate(async (row, expected) => {
      for(let i=0;i<60 && innerWidth!==expected;i++) await new Promise(resolve=>requestAnimationFrame(resolve));
      if(innerWidth!==expected) throw Error('Incorrect frame width: '+innerWidth);
    },width);
    assert.ok(await panel.locator('header').evaluate(row => row.scrollWidth <= row.clientWidth && row.offsetHeight < 50 && row.lastElementChild.getBoundingClientRect().right <= innerWidth));
  }
  await phone.setViewportSize({width:360,height:800});
  await panel.locator('#take').tap({trial:true});
  await phone.screenshot({path:path.join(shots,'15-empty.png')});
  console.log('PASS single-row controls at 320/360/390/412/768/1440 and no broken image');
  await panel.locator('#take').tap();
  await panel.getByText('交还',{exact:true}).waitFor();
  const url = panel.locator('#url');
  await url.fill(site.base+'/second');
  await panel.getByRole('button',{name:'打开',exact:true}).tap();
  await panel.locator('.tab.on').waitFor({timeout:45000}).catch(async error=>{console.log('panel:',await panel.locator('#err').textContent());throw error});
  await frame.waitFor({state:'visible',timeout:30000});
  assert.ok(await frame.evaluate(img => img.naturalWidth > 0));
  await phone.screenshot({path:path.join(shots,'15-real.png')});
  console.log('PASS human takeover, local navigation, live image decoded');
  await panel.locator('#close').tap();
  await phone.locator('#browser-modal').waitFor({state:'detached'});
  console.log('PASS return to chat');
} finally {
  await browser?.close();
  worker.kill('SIGTERM');
  await gw.cleanup();
  await site.close();
  fs.rmSync(scratch, { recursive: true, force: true });
}
