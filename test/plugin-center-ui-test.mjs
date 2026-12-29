// Real Chromium against an isolated Mobile server: import, inspect, connect, stop, uninstall and reinstall.
const playwrightPath = process.env.PLAYWRIGHT_CORE ?? "/home/aldebaran/workspace/multi-user-browser/node_modules/playwright-core/index.mjs";
const { chromium } = await import(playwrightPath);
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
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "plugin-center-"));
const home = path.join(scratch, "home");
const agent = path.join(scratch, "agent");
const cwd = path.join(scratch, "work");
const shots = path.join(workspace, "uploads/plugin-center");
for (const dir of [home, agent, cwd, shots]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(agent, "models.json"), JSON.stringify({ providers: { stub: { baseUrl: "http://127.0.0.1:1/v1", api: "openai-completions", apiKey: "stub", models: [{ id: "local" }] } } }));
fs.writeFileSync(path.join(agent, "settings.json"), JSON.stringify({ defaultProvider: "stub", defaultModel: "local" }));
const manifest = fs.readFileSync(path.join(workspace, "test/fixtures/plugin-clock/plugin.json"), "utf8");
const bundle = path.join(scratch, "clock.json");
fs.writeFileSync(bundle, JSON.stringify([["plugin.json", manifest]]));
// One isolated frontend build so this test never touches the live dist directory.
execFileSync(process.execPath, [path.join(workspace, "frontend/node_modules/vite/bin/vite.js"), "build", "--outDir", path.join(scratch, "web"), "--emptyOutDir", "--logLevel", "warn"], { cwd: path.join(workspace, "frontend") });
const probe = http.createServer().listen(0, "127.0.0.1");
await once(probe, "listening");
const port = probe.address().port;
await new Promise(resolve => probe.close(resolve));
const fixture = http.createServer((req, res) => res.writeHead(req.url === "/health" ? 200 : 404).end());
fixture.listen(0, "127.0.0.1");
await once(fixture, "listening");
const fixtureOrigin = `http://127.0.0.1:${fixture.address().port}`;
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
	browser = await chromium.launch({ executablePath: chrome, args: ["--no-sandbox"] });
	const page = await browser.newPage({ viewport: { width: 390, height: 820 } });
	const errors = [];
	page.on("pageerror", error => errors.push(error.message));
	await page.goto(`http://127.0.0.1:${port}/?token=${token}#/plugins`);
	await page.getByText("还没有插件。", { exact: false }).waitFor();
	await page.getByLabel("导入本地接入包").setInputFiles(bundle);
	await page.getByRole("button", { name: /Clock/ }).waitFor();
	await page.screenshot({ path: path.join(shots, "center-390.png") });
	await page.getByRole("button", { name: /Clock/ }).click();
	const dialog = page.getByRole("dialog", { name: "插件 Clock" });
	await dialog.getByText("还没有连接到已有服务").waitFor();
	await dialog.getByText("已安装版本 1.0.0").waitFor();
	await page.screenshot({ path: path.join(shots, "detail-390.png") });
	await dialog.getByRole("button", { name: "连接已有服务" }).click();
	await dialog.getByLabel("服务地址").fill(fixtureOrigin);
	await dialog.getByLabel("访问令牌").fill("fixture-plugin-token");
	await dialog.getByRole("button", { name: "连接并检查" }).click();
	await dialog.getByText("运行中").waitFor({ timeout: 10000 });
	await dialog.getByText("已连接", { exact: true }).waitFor();
	await page.screenshot({ path: path.join(shots, "connected-390.png") });
	await dialog.getByRole("button", { name: "停用" }).click();
	await dialog.getByText("未启动").waitFor();
	await dialog.getByText("已停用", { exact: true }).waitFor();
	await dialog.getByRole("button", { name: "卸载并保留数据" }).click();
	await dialog.getByRole("button", { name: "确认卸载" }).click();
	await dialog.waitFor({ state: "detached" });
	await page.getByText("还没有插件。", { exact: false }).waitFor();
	assert.equal((await fetch(`${fixtureOrigin}/health`)).status, 200, "external service is still running");
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.getByLabel("导入本地接入包").setInputFiles(bundle);
	await page.getByRole("button", { name: /Clock/ }).waitFor();
	await page.screenshot({ path: path.join(shots, "center-1440.png") });
	assert.deepEqual(errors, []);
	console.log("PASS Chromium plugin center: local import, detail/logs, connect, stop, uninstall, reinstall at 390/1440");
} finally {
	await browser?.close();
	worker.kill("SIGTERM");
	fixture.close();
	fs.rmSync(scratch, { recursive: true, force: true });
}
