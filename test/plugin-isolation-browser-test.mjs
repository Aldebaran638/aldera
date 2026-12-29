// Real Chromium: a plugin page cannot read host storage, reach the network, open windows, or close itself through global postMessage.
const playwrightPath = process.env.PLAYWRIGHT_CORE ?? "/home/aldebaran/workspace/multi-user-browser/node_modules/playwright-core/index.mjs";
const { chromium } = await import(playwrightPath);
import assert from "node:assert/strict";
import { build } from "../frontend/node_modules/esbuild/lib/main.js";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const workspace = path.resolve(import.meta.dirname, "..");
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "plugin-frame-"));
const chrome = process.env.CHROME_BIN ?? path.join(os.homedir(), ".cache/ms-playwright/chromium-1234/chrome-linux64/chrome");
const hits = new Map();
let browser;
try {
	const out = path.join(scratch, "app.js");
	await build({
		entryPoints: [path.join(workspace, "frontend/test/fixtures/pluginHarness.tsx")], bundle: true, outfile: out,
		format: "esm", jsx: "automatic", absWorkingDir: path.join(workspace, "frontend"),
		define: { "process.env.NODE_ENV": '"production"' },
	});
	const app = fs.readFileSync(out);
	const server = http.createServer((req, res) => {
		hits.set(req.url, (hits.get(req.url) ?? 0) + 1);
		if (req.url === "/") return res.writeHead(200, { "Content-Type": "text/html" }).end('<!doctype html><div id="root"></div><script type="module" src="/app.js"></script>');
		if (req.url === "/app.js") return res.writeHead(200, { "Content-Type": "text/javascript" }).end(app);
		res.writeHead(403).end("blocked");
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	browser = await chromium.launch({ executablePath: chrome, args: ["--no-sandbox"] });
	const page = await browser.newPage({ viewport: { width: 390, height: 720 } });
	await page.goto(`http://127.0.0.1:${server.address().port}/`);
	await page.getByRole("button", { name: "open plugin" }).click();
	const frame = page.frames().find(item => item !== page.mainFrame());
	assert.ok(frame, "sandbox frame mounted");
	const frameElement = await frame.frameElement();
	assert.equal(await frameElement.getAttribute("sandbox"), "allow-scripts");
	const src = await frameElement.getAttribute("src");
	assert.ok(src?.startsWith("data:text/html;charset=utf-8,"));
	assert.doesNotMatch(src, /token|session/i);
	await frame.waitForFunction(() => window.__send && window.__results.fetch !== "pending", null, { timeout: 5000 });
	await page.waitForTimeout(250);
	const results = await frame.evaluate(() => window.__results);
	assert.equal(results.storage, "blocked");
	assert.equal(results.worker, "blocked");
	assert.equal(results.fetch, "blocked");
	assert.equal(await page.locator("#closed").textContent(), "0", "parent.postMessage did not close");
	assert.equal(await frameElement.isVisible(), true);
	await frame.evaluate(() => window.__send());
	await page.waitForFunction(() => document.querySelector("#closed")?.textContent === "1");
	assert.equal(await page.locator("iframe").count(), 0, "private port closed this frame");
	for (const blocked of ["/img", "/worker.js", "/popup", "/leak", "/top"]) {
		assert.equal(hits.get(blocked) ?? 0, 0, `${blocked} never reached the network`);
	}
	fs.mkdirSync(path.join(workspace, "uploads/plugin-isolation"), { recursive: true });
	await page.screenshot({ path: path.join(workspace, "uploads/plugin-isolation/sandbox-390.png") });
	console.log("PASS Chromium isolated plugin: no host storage/network/popups; global close ignored; owned port closes once");
	server.close();
} finally {
	await browser?.close();
	fs.rmSync(scratch, { recursive: true, force: true });
}
