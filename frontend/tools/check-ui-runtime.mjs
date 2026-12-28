// 终端运行时巡检器：抓架构合规但实际运行会出问题的情况
// （手机端横向溢出、WebView 高度塌陷、运行时 JS 报错）。
// 只巡非聊天路由，绝不打开会话，因此不会误杀正在运行的 Agent。
// 用法：node tools/check-ui-runtime.mjs   （PI_PORT 可覆盖端口，默认 4781）
import fs from "node:fs";
import path from "node:path";

const { chromium } = await import(
  process.env.PLAYWRIGHT_PATH ||
    "/home/aldebaran/workspace/multi-user-browser/node_modules/playwright-core/index.mjs"
);

const token = fs.readFileSync(path.join(process.env.HOME || "", ".pi-mobile/token"), "utf8").trim();
const base = `http://127.0.0.1:${process.env.PI_PORT || 4781}/?token=${token}`;

// 全部非聊天路由（都不带 session 参数，不连当前活跃会话）
const ROUTES = [
  "#/home",
  "#/browse",
  "#/sessions",
  "#/prompts",
  "#/skills",
  "#/requests",
  "#/feedback",
  "#/network",
  "#/qwen",
  "#/ports",
  "#/settings",
  "#/cockpit",
];

const VIEWPORTS = [
  { name: "mobile-390", width: 390, height: 820 },
  { name: "desktop-1280", width: 1280, height: 800 },
];

const SKINS = [
  { plugin: "tno-neural-1962", theme: "dark", label: "1962-dark" },
  { plugin: "tno-neural-1962", theme: "light", label: "1962-light" },
];

let browser;
const failures = [];

try {
  browser = await chromium.launch();

  for (const skin of SKINS) {
    for (const vp of VIEWPORTS) {
      const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));

      // 主题键与 src/theme/themeEngine.ts 的 keys 一致
      await page.addInitScript(({ plugin, theme }) => {
        localStorage.setItem("pi-theme-plugin", plugin);
        localStorage.setItem("pi-theme", theme);
      }, skin);

      for (const route of ROUTES) {
        await page.goto(`${base}${route}`, { waitUntil: "domcontentloaded" });
        await page.waitForTimeout(550);

        const metrics = await page.evaluate(() => {
          const doc = document.documentElement;
          const main = document.querySelector("main, #root");
          const rect = main ? main.getBoundingClientRect() : { height: 0 };
          return {
            overflowX: doc.scrollWidth - window.innerWidth,
            mainHeight: Math.round(rect.height),
          };
        });

        if (metrics.overflowX > 1) {
          failures.push(`[${skin.label}][${vp.name}] ${route} 横向溢出 ${metrics.overflowX}px`);
        }
        if (metrics.mainHeight < 200) {
          failures.push(`[${skin.label}][${vp.name}] ${route} 主容器高度异常塌陷 (${metrics.mainHeight}px)`);
        }
      }

      if (errors.length) {
        failures.push(`[${skin.label}][${vp.name}] JS 报错: ${errors.join(" | ")}`);
      }
      await page.close();
    }
  }

  // 返回总管运行时契约：真实页面里验证浮层消费返回、根页退出与路由滚动恢复。
  const contract = async (route, check) => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`${base}${route}`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(550);
    try { await check(page); }
    catch (error) { failures.push(`[返回契约] ${route}: ${error.message}`); }
    if (errors.length) failures.push(`[返回契约] ${route} JS 报错: ${errors.join(" | ")}`);
    await page.close();
  };

  await contract("#/settings", async (page) => {
    const hook = await page.evaluate(() => typeof window.__piHandleBack);
    if (hook !== "function") throw new Error("window.__piHandleBack 未暴露");
    await page.getByRole("button", { name: "页面说明" }).first().click();
    await page.waitForTimeout(150);
    if (!(await page.locator(".menu-pop").count())) throw new Error("页面说明浮层未打开");
    const consumed = await page.evaluate(() => window.__piHandleBack());
    if (consumed !== "consumed") throw new Error(`浮层返回结果应为 consumed，实际 ${consumed}`);
    await page.waitForTimeout(300);
    if (await page.locator(".menu-pop").count()) throw new Error("返回后浮层仍未关闭");
    const exit = await page.evaluate(() => window.__piHandleBack());
    if (exit !== "exit") throw new Error(`根页返回结果应为 exit，实际 ${exit}`);
  });

  await contract("#/qwen", async (page) => {
    await page.getByRole("button", { name: "用量", exact: true }).click();
    await page.waitForTimeout(150);
    await page.getByRole("button", { name: "服务商" }).click();
    await page.waitForTimeout(150);
    if (!(await page.locator(".choice-sheet").count())) throw new Error("选择浮层未打开");
    const consumed = await page.evaluate(() => window.__piHandleBack());
    if (consumed !== "consumed") throw new Error(`选择浮层返回结果应为 consumed，实际 ${consumed}`);
    await page.waitForTimeout(350);
    if (await page.locator(".choice-sheet").count()) throw new Error("选择浮层未随返回关闭");
  });

  // 零占位滚动条契约：展开侧栏区块时 .sidebar-body 宽度不许变化，且不出现原生占宽滚动条。
  await contract("#/home", async (page) => {
    const widthOf = () => page.evaluate(() => document.querySelector(".sidebar-body")?.clientWidth ?? 0);
    const before = await widthOf();
    if (!before) throw new Error("侧栏滚动区未出现");
    const appsToggle = page.locator(".sidebar-section-toggle", { hasText: "应用" }).first();
    if (await appsToggle.count()) {
      await appsToggle.click();
      await page.waitForTimeout(400);
    }
    const after = await widthOf();
    if (after !== before) throw new Error(`展开侧栏区块后滚动区宽度变化：${before} -> ${after}`);
    const nativeBar = await page.evaluate(() => {
      const el = document.querySelector(".sidebar-body");
      return el ? el.offsetWidth - el.clientWidth : -1;
    });
    if (nativeBar !== 0) throw new Error(`侧栏仍有占宽原生滚动条（${nativeBar}px）`);
    // 滚动后悬浮滑块必须留在容器可视范围内（外层不滚动锚定，不能被内容带出顶部）。
    await page.evaluate(() => {
      const vp = document.querySelector(".sidebar-body .scroll-viewport");
      if (vp) vp.scrollTop = Math.min(240, vp.scrollHeight);
    });
    await page.waitForTimeout(350);
    if (!(await page.locator(".sidebar-body .scroll-thumb").count())) {
      // 桌面端侧栏内容若比视口矮就没有可滚距离：先确认无溢出则跳过位置断言。
      const overflow = await page.evaluate(() => {
        const vp = document.querySelector(".sidebar-body .scroll-viewport");
        return vp ? vp.scrollHeight - vp.clientHeight : 0;
      });
      if (overflow <= 0) return;
      throw new Error(`侧栏可滚动（溢出 ${overflow}px）但未出现悬浮滑块`);
    }
    const thumbBox = await page.evaluate(() => {
      const box = document.querySelector(".sidebar-body")?.getBoundingClientRect();
      const thumb = document.querySelector(".sidebar-body .scroll-thumb")?.getBoundingClientRect();
      if (!box || !thumb) return null;
      return {top: thumb.top, bottom: thumb.bottom, boxTop: box.top, boxBottom: box.bottom};
    });
    if (!thumbBox) throw new Error("滚动侧栏后未出现悬浮滑块");
    if (thumbBox.top < thumbBox.boxTop || thumbBox.bottom > thumbBox.boxBottom)
      throw new Error(`悬浮滑块滚出可视区：thumb ${Math.round(thumbBox.top)}-${Math.round(thumbBox.bottom)} vs 容器 ${Math.round(thumbBox.boxTop)}-${Math.round(thumbBox.boxBottom)}`);
  });

  await contract("#/prompts", async (page) => {
    await page.setViewportSize({ width: 1280, height: 600 });
    await page.waitForFunction(() => {
      const main = document.querySelector(".page-scroll") ?? document.querySelector("main");
      return !!main && main.scrollHeight > main.clientHeight + 100;
    });
    const scrolled = await page.evaluate(() => {
      const main = document.querySelector(".page-scroll") ?? document.querySelector("main");
      if (!main) return 0;
      main.scrollTop = 200;
      return main.scrollTop;
    });
    if (scrolled < 100) throw new Error(`页面不可滚动，无法验证滚动恢复（${scrolled}）`);
    await page.locator(".app-sidebar").getByRole("button", { name: "设置", exact: true }).click();
    await page.waitForFunction(() => location.hash.startsWith("#/settings"));
    await page.waitForTimeout(200);
    await page.evaluate(() => history.back());
    await page.waitForFunction(() => location.hash.startsWith("#/prompts"));
    await page.waitForTimeout(500);
    const restored = await page.evaluate(() => (document.querySelector(".page-scroll") ?? document.querySelector("main"))?.scrollTop ?? 0);
    if (restored < 150) throw new Error(`返回后滚动位置未恢复（${restored}）`);
  });
} finally {
  await browser?.close().catch(() => {});
}

if (failures.length) {
  console.error("✗ 终端巡检发现异常：\n" + failures.map((f) => "  - " + f).join("\n"));
  process.exit(1);
}
console.log("✓ 终端巡检全部通过（暗/亮 1962 × 手机/桌面，0 溢出、0 塌陷、0 报错，返回契约通过）");
