// Codex 额度效率折线：按 5 小时窗口显示每 1% 额度对应的等效输入 token。
import {cleanup, render, screen, within} from "@testing-library/react";
import {afterEach, expect, test, vi} from "vitest";
import AiUsageScreen from "../src/screens/AiUsage";
import {resetRouteSnapshots} from "../src/store/routeSnapshot";
import {quotaFixture, usageFixture} from "./quotaFixture";

afterEach(() => { cleanup(); resetRouteSnapshots(); vi.useRealTimers(); vi.unstubAllGlobals(); });

test("Codex 额度效率折线绘制多个 5 小时窗口并给出变化", async () => {
	vi.useFakeTimers({toFake: ["Date"]});
	const now = Date.parse("2026-12-27T12:00:00.000Z");
	vi.setSystemTime(now);
	const hour = 3_600_000;
	const start = now - 14 * hour;
	const codex = {
		at: now,
		plan: "plus",
		meters: [{
			duration: 18_000_000, reset: now + 3 * hour, used: 30, rate: 4, eta: now + 5 * hour,
			curve: [{at: now - 2 * hour, usedPercent: 0}, {at: now, usedPercent: 30}], models: [],
		}],
		windows: [
			{start, reset: start + 5 * hour, at: start + 4 * hour, used: 40, equivalent: 800_000, perPoint: 20_000, samples: 5, complete: true},
			{start: start + 5 * hour, reset: start + 10 * hour, at: start + 9 * hour, used: 60, equivalent: 1_500_000, perPoint: 25_000, samples: 7, complete: true},
			{start: start + 10 * hour, reset: start + 15 * hour, at: now, used: 30, equivalent: 900_000, perPoint: 30_000, samples: 4, complete: false},
		],
	};
	vi.stubGlobal("fetch", async (input: string) => {
		const url = String(input);
		if (url === "/api/apps/quota") return Response.json(quotaFixture({codex}));
		if (url.startsWith("/api/apps/aiusage")) return Response.json(usageFixture());
		throw new Error(`unexpected request ${url}`);
	});
	render(<AiUsageScreen/>);
	const section = await screen.findByLabelText("Codex 额度效率变化");
	const chart = within(section).getByRole("img", {name: /每 1% 额度等效输入 token 折线：.*20,000.*30,000/});
	expect(chart.tagName.toLowerCase()).toBe("svg");
	expect(within(section).getByText("最新每 1%")).toBeTruthy();
	expect(within(section).getByText("30.0k token")).toBeTruthy();
	expect(within(section).getByText("+20.0%")).toBeTruthy();
	expect(within(section).getByText("3 个 5 小时窗口")).toBeTruthy();
	expect(section.querySelector(".quota-chart-line")?.getAttribute("d")).toContain("L");
	expect(within(section).getByText("30% · 进行中")).toBeTruthy();
});
