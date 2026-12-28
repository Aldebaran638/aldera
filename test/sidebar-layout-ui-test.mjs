// Real Chromium: sidebar floating rows stay inside their gutters at 280/244px, and the pending
// badge opens an anchored list without moving the rows beneath it.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const playwrightPath = process.env.PLAYWRIGHT_CORE ?? "/home/aldebaran/workspace/multi-user-browser/node_modules/playwright-core/index.mjs";
const { chromium } = await import(playwrightPath);
const chrome = process.env.CHROME_BIN ?? path.join(os.homedir(), ".cache/ms-playwright/chromium-1234/chrome-linux64/chrome");
const workspace = path.resolve(import.meta.dirname, "..");
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "pm-sidebar-layout-"));
const home = path.join(scratch, "home");
const agent = path.join(scratch, "agent");
const cwd = path.join(scratch, "work");
for (const dir of [home, agent, cwd]) fs.mkdirSync(dir, { recursive: true });
const shots = path.join(os.homedir(), "workspace/pi-mobile/uploads/sidebar-layout");
fs.mkdirSync(shots, { recursive: true });
fs.writeFileSync(path.join(agent, "models.json"), JSON.stringify({ providers: { stub: {
	baseUrl: "http://127.0.0.1:1/v1", api: "openai-completions", apiKey: "stub", models: [{ id: "local" }],
} } }));
fs.writeFileSync(path.join(agent, "settings.json"), JSON.stringify({ defaultProvider: "stub", defaultModel: "local" }));

const probe = http.createServer().listen(0, "127.0.0.1");
await once(probe, "listening");
const port = probe.address().port;
await new Promise(resolve => probe.close(resolve));
const worker = spawn(process.execPath, [path.join(workspace, "server/server.mts")], {
	env: { HOME: home, PATH: process.env.PATH, PI_CODING_AGENT_DIR: agent, PI_MOBILE_PORT: String(port), PI_MOBILE_HOST: "127.0.0.1", PI_MOBILE_RELEASE_WEB: path.join(workspace, "frontend", "dist"), PI_MOBILE_WORKSPACE: workspace },
});
let log = "";
worker.stdout.on("data", chunk => { log += chunk; });
worker.stderr.on("data", chunk => { log += chunk; });

const rows = Array.from({ length: 10 }, (_, i) => ({
	path: `/sessions/row-${i}.jsonl`, id: `row-${i}`, cwd: "/home/me/repository-with-a-long-name",
	name: i === 0 ? "一个很长很长用来检查窄侧栏省略而不挤压右侧徽章的会话标题" : `会话 ${i}`,
	created: "2026-01-01T00:00:00.000Z", modified: `2026-01-${String(20 - i).padStart(2, "0")}T00:00:00.000Z`,
	messageCount: i + 1, firstMessage: `内容 ${i}`, allMessagesText: "", open: false, running: i === 1, interrupted: false,
	phase: i === 1 ? "running" : "ended",
	pending: i === 0 ? { questions: 12, dialogs: 0, reviews: 0, queue: 0, blocked: 11 } : i === 2 ? { questions: 0, dialogs: 1, queue: 2, blocked: 0, reviews: 0 } : undefined,
}));

let browser;
try {
	for (let i = 0; i < 150 && !log.includes("local:"); i++) await sleep(200);
	assert.ok(log.includes("local:"), `worker did not start: ${log.slice(-400)}`);
	const token = fs.readFileSync(path.join(home, ".pi-mobile/token"), "utf8").trim();
	browser = await chromium.launch({ executablePath: chrome, args: ["--no-sandbox"] });

	for (const width of [280, 244]) {
		const page = await browser.newPage({ viewport: { width: 1280, height: 820 } });
		const errors = [];
		page.on("pageerror", error => errors.push(error.message));
		await page.route("**/api/sessions-all**", route => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ sessions: rows }) }));
		await page.addInitScript(value => {
			localStorage.setItem("pi-sidebar-width", String(value));
			localStorage.removeItem("pi-sidebar-open:recent");
			localStorage.removeItem("pi-sidebar-open:apps");
		}, width);
		await page.goto(`http://127.0.0.1:${port}/?token=${token}#/home`, { waitUntil: "domcontentloaded" });
		await page.waitForSelector(".sidebar-session", { timeout: 20_000 });
		await page.waitForSelector(".pending-toggle", { timeout: 20_000 });
		await sleep(150);

		const metrics = await page.evaluate(() => {
			const body = document.querySelector(".sidebar-body").getBoundingClientRect();
			const viewport = document.querySelector(".sidebar-body > .scroll-viewport");
			const style = getComputedStyle(viewport);
			const items = [...document.querySelectorAll(".sidebar-session")];
			const first = items[0].getBoundingClientRect();
			const second = items[1].getBoundingClientRect();
			const rowStyle = getComputedStyle(items[0]);
			const icon = items[0].querySelector(".session-row svg.ic").getBoundingClientRect();
			const copy = items[0].querySelector(".session-copy").getBoundingClientRect();
			const meta = items[0].querySelector(".sidebar-session-meta").getBoundingClientRect();
			const toggle = items[0].querySelector(".pending-toggle").getBoundingClientRect();
			const badge = items[0].querySelector(".pending-toggle .ui-badge");
			const badgeBox = badge.getBoundingClientRect();
			const dot = items[0].querySelector(".sidebar-session-meta .row-marks").getBoundingClientRect();
			const nav = document.querySelector(".nav-item").getBoundingClientRect();
			const navStyle = getComputedStyle(document.querySelector(".nav-item"));
			const seg = document.querySelector(".sidebar-seg");
			const segStyle = seg ? getComputedStyle(seg) : null;
			return {
				paddingLeft: +parseFloat(style.paddingLeft).toFixed(1), paddingRight: +parseFloat(style.paddingRight).toFixed(1),
				rowLeft: first.left - body.left, rowRight: body.right - first.right,
				gap: +(second.top - first.bottom).toFixed(1), radius: rowStyle.borderRadius,
				borderBottom: rowStyle.borderBottomColor, overflow: document.documentElement.scrollWidth - innerWidth,
				vpOverflow: viewport.scrollWidth - viewport.clientWidth,
				iconLeftGap: icon.left - first.left, copyLeft: copy.left, metaRight: first.right - meta.right,
				iconToCopy: copy.left - icon.right, copyToMeta: meta.left - copy.right, toggleToDot: dot.left - toggle.right,
				badgeFits: badge.scrollWidth <= badge.clientWidth + 1, badgeText: badge.textContent,
				rowText: items[0].textContent,
				navHeight: nav.height, navRadius: navStyle.borderRadius,
				segRadius: segStyle?.borderRadius ?? null, segPadding: segStyle?.paddingLeft ?? null,
			};
		});
		assert.ok(metrics.paddingLeft >= 7.5 && metrics.paddingLeft <= 10.5, `${width}: 视口左内边距 ${metrics.paddingLeft}`);
		assert.ok(metrics.paddingRight >= 7.5 && metrics.paddingRight <= 10.5, `${width}: 视口右内边距 ${metrics.paddingRight}`);
		assert.ok(metrics.rowLeft >= 7.5 && metrics.rowRight >= 7.5, `${width}: 行不贴边 ${metrics.rowLeft}/${metrics.rowRight}`);
		assert.ok(Math.abs(metrics.gap - 2) <= 0.6, `${width}: 行间垂直间距 ${metrics.gap}`);
		assert.match(metrics.radius, /^(9px|min\(9px, .*\))$/, `${width}: 行圆角`);
		assert.match(metrics.borderBottom, /rgba?\([^)]*,\s*0\)|transparent/, `${width}: 无满宽分割线 ${metrics.borderBottom}`);
		assert.equal(metrics.overflow, 0, `${width}: 页面无横向溢出`);
		assert.equal(metrics.vpOverflow, 0, `${width}: 侧栏无横向滚动`);
		assert.ok(metrics.iconLeftGap >= 11, `${width}: 图标离行首留白 ${metrics.iconLeftGap}`);
		assert.ok(metrics.iconToCopy >= 7, `${width}: 图标与标题不重叠 ${metrics.iconToCopy}`);
		assert.ok(metrics.copyToMeta >= 7, `${width}: 标题与元数据不重叠 ${metrics.copyToMeta}`);
		assert.ok(metrics.toggleToDot >= 5, `${width}: 徽章与状态圆点不重叠 ${metrics.toggleToDot}`);
		assert.ok(metrics.metaRight >= 7, `${width}: 元数据不贴右缘 ${metrics.metaRight}`);
		assert.ok(metrics.badgeFits && metrics.badgeText === "23", `${width}: 两位数徽章完整 ${metrics.badgeText}`);
		assert.match(metrics.rowText, /~\/repository-with-a-long-name/, `${width}: 路径缩写主目录`);
		assert.ok(Math.abs(metrics.navHeight - 34) <= 0.6, `${width}: 顶部导航 34px ${metrics.navHeight}`);
		assert.match(metrics.navRadius, /^(9px|min\(9px, .*\))$/, `${width}: 顶部导航圆角`);
		if (metrics.segRadius) assert.equal(metrics.segRadius, "999px", `${width}: 目录切换胶囊轨道`);

		// Active row gets the inset accent bar without touching the icon.
		const active = await page.evaluate(() => {
			const item = document.querySelector(".sidebar-session");
			item.classList.add("active");
			item.querySelector(".session-row").setAttribute("aria-current", "page");
			const bar = getComputedStyle(item, "::before");
			const icon = item.querySelector(".session-row svg.ic").getBoundingClientRect();
			const box = item.getBoundingClientRect();
			const style = getComputedStyle(item);
			return { left: bar.left, width: bar.width, radius: bar.borderRadius, gap: icon.left - box.left - parseFloat(bar.left) - parseFloat(bar.width), borderLeft: style.borderLeftColor, borderTop: style.borderTopColor };
		});
		assert.equal(active.left, "4px", `${width}: 选中竖条内缩 4px`);
		assert.equal(active.width, "3px", `${width}: 选中竖条宽度`);
		assert.ok(active.gap >= 4, `${width}: 竖条与图标呼吸间距 ${active.gap}`);
		assert.match(active.borderLeft, /rgba?\([^)]*,\s*0\)|transparent/, `${width}: 左侧不再叠第二条边框`);
		await page.evaluate(() => {
			const item = document.querySelector(".sidebar-session");
			item.classList.remove("active");
			item.querySelector(".session-row").removeAttribute("aria-current");
		});

		// Pending popover: anchored, no inline insertion, zero row movement.
		const before = await page.evaluate(() => [...document.querySelectorAll(".sidebar-session, .dir-row")].map(node => node.getBoundingClientRect().top));
		const toggle = page.locator(".pending-toggle").first();
		await toggle.click();
		await page.waitForSelector(".pending-pop", { state: "visible" });
		const pop = await page.evaluate(() => {
			const panel = document.querySelector(".pending-pop");
			const badge = document.querySelector(".pending-toggle").getBoundingClientRect();
			const box = panel.getBoundingClientRect();
			return { role: panel.getAttribute("role"), header: !!panel.querySelector("header"), close: !!panel.querySelector('[aria-label="关闭"]'), labels: [...panel.querySelectorAll(".pending-item span")].map(node => node.textContent), text: panel.textContent, left: box.left, right: box.right, top: box.top, bottom: box.bottom, badge: { left: badge.left, right: badge.right, top: badge.top, bottom: badge.bottom }, width: box.width, vw: innerWidth, vh: innerHeight };
		});
		assert.equal(pop.role, "dialog", `${width}: 锚定浮层`);
		assert.equal(pop.header, false, `${width}: 浮层无头部`);
		assert.equal(pop.close, false, `${width}: 浮层无关闭按钮`);
		assert.deepEqual(pop.labels, ["待回答", "任务阻塞"], `${width}: 只列非零类别`);
		assert.ok(pop.width <= 220.5, `${width}: 浮层不过宽 ${pop.width}`);
		assert.ok(pop.left >= 7.5 && pop.right <= pop.vw - 7.5 && pop.top >= 0 && pop.bottom <= pop.vh, `${width}: 浮层留在视口内`);
		const after = await page.evaluate(() => [...document.querySelectorAll(".sidebar-session, .dir-row")].map(node => node.getBoundingClientRect().top));
		assert.deepEqual(after.map(value => Math.round(value * 10) / 10), before.map(value => Math.round(value * 10) / 10), `${width}: 打开浮层零垂直抖动`);
		await sleep(250);
		await page.screenshot({ path: path.join(shots, `sidebar-${width}-pending.png`) });

		await page.keyboard.press("Escape");
		await page.waitForSelector(".pending-pop", { state: "detached", timeout: 2000 });
		await toggle.click();
		await page.waitForSelector(".pending-pop", { state: "visible" });
		await page.mouse.click(900, 300);
		await page.waitForSelector(".pending-pop", { state: "detached", timeout: 2000 });
		await toggle.click();
		await page.waitForSelector(".pending-pop", { state: "visible" });
		await page.evaluate(() => document.querySelector(".sidebar-body > .scroll-viewport").dispatchEvent(new Event("scroll")));
		await page.waitForSelector(".pending-pop", { state: "detached", timeout: 2000 });
		await toggle.click();
		await page.waitForSelector(".pending-pop", { state: "visible" });
		await page.locator(".pending-item", { hasText: "待回答" }).click();
		assert.match(await page.evaluate(() => location.hash), /#\/chat\?.*session=/, `${width}: 点类别直达会话`);
		assert.deepEqual(errors, [], `${width}: 页面无异常 ${errors.join("; ")}`);
		await page.close();
	}

	// The user's neural theme used to add its own inset shadow on the inner nav-row; only the base bar may remain.
	const themed = await browser.newPage({ viewport: { width: 1280, height: 820 } });
	await themed.route("**/api/sessions-all**", route => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ sessions: rows }) }));
	await themed.addInitScript(() => {
		localStorage.setItem("pi-theme-plugin", "tno-neural-1962");
		localStorage.setItem("pi-theme", "dark");
		localStorage.removeItem("pi-sidebar-open:recent");
		localStorage.removeItem("pi-sidebar-open:apps");
	});
	await themed.goto(`http://127.0.0.1:${port}/?token=${token}#/home`, { waitUntil: "domcontentloaded" });
	await themed.waitForSelector(".sidebar-session", { timeout: 20_000 });
	const themeCheck = await themed.evaluate(() => {
		const item = document.querySelector(".sidebar-session");
		item.classList.add("active");
		item.querySelector(".session-row").setAttribute("aria-current", "page");
		const outer = getComputedStyle(item), inner = getComputedStyle(item.querySelector(".session-row")), bar = getComputedStyle(item, "::before");
		return { innerShadow: inner.boxShadow, innerBackground: inner.backgroundColor, borderLeft: outer.borderLeftColor, barLeft: bar.left, barWidth: bar.width };
	});
	assert.equal(themeCheck.innerShadow, "none", `tno 主题不再给内层 nav-row 叠左侧阴影: ${themeCheck.innerShadow}`);
	assert.match(themeCheck.innerBackground, /rgba?\([^)]*,\s*0\)|transparent/, `tno 主题内层背景透明: ${themeCheck.innerBackground}`);
	assert.match(themeCheck.borderLeft, /rgba?\([^)]*,\s*0\)|transparent/, `tno 主题外框左边透明: ${themeCheck.borderLeft}`);
	assert.equal(themeCheck.barLeft, "4px", "tno 主题只留底座内缩竖条");
	await sleep(250);
	await themed.locator(".sidebar-session").first().screenshot({ path: path.join(shots, "sidebar-tno-active-row.png") });
	await themed.close();

	console.log("PASS sidebar layout: 280/244 gutters, floating rows, clipped-safe badge, anchored zero-shift popover");
} finally {
	if (browser) await browser.close();
	worker.kill("SIGTERM");
	fs.rmSync(scratch, { recursive: true, force: true });
}
process.exit(0);
