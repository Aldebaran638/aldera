// 浏览器面板：旁观只看，接管按钮点后才发输入；交还按钮恢复 AI 操作提示。
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const sent: unknown[] = [];
vi.mock("../src/store/runtime", () => ({
	send: (message: unknown) => { sent.push(message); return true; },
}));

const { BrowserPanel } = await import("../src/components/browser/BrowserPanel");
const { useAuthStore, useOverlayStore } = await import("../src/store/stores");

function setup(controller: string) {
	useOverlayStore.setState({
		browserPages: [{ id: "p1", url: "http://x.test/", title: "Home", active: true, favicon: "http://x.test/favicon.ico" }, { id: "p2", url: "https://example.com/", title: "Ex", active: false }],
		browserActiveId: "p1",
		browserController: controller,
		browserFrame: "AAAA",
		browserError: undefined,
	});
	return render(<BrowserPanel close={() => {}} />);
}

beforeEach(() => { sent.length = 0; useAuthStore.setState({ connection: "online" }); });
afterEach(() => { cleanup(); useOverlayStore.setState({ browserPages: [], browserFrame: undefined }); });

describe("浏览器面板", () => {
	test("旁观时点画面不发任何输入", () => {
		setup("ai");
		expect(screen.getByLabelText("AI 操作中")).not.toBeNull();
		expect(screen.queryByText(/旁观模式/)).toBeNull();
		fireEvent.pointerDown(screen.getByAltText("浏览器实时画面"));
		expect(sent.filter(m => (m as { type: string }).type === "browser-input")).toEqual([]);
	});
	test("接管后标签可切换，旁观标签只读", () => {
		setup("self");
		fireEvent.click(screen.getByRole("button", {name: "Ex"}));
		expect(sent).toContainEqual({type: "browser-activate", id: "p2"});
		cleanup(); sent.length = 0;
		setup("ai");
		expect(screen.getByRole("button", {name: "Ex"}).hasAttribute("disabled")).toBe(true);
	});
	test("点接管发 takeover，接管后全屏且直接把画面点击交给浏览器", () => {
		const view = setup("ai");
		fireEvent.click(screen.getByText("接管"));
		expect(sent).toContainEqual({ type: "browser-takeover" });
		view.unmount();
		setup("self");
		expect(screen.getByLabelText("你接管中")).not.toBeNull();
		expect(screen.getByText("交还")).not.toBeNull();
		const img = screen.getByAltText("浏览器实时画面");
		img.getBoundingClientRect = () => ({ x: 0, y: 0, width: 100, height: 50, left: 0, top: 0, right: 100, bottom: 50, toJSON: () => {} }) as never;
		fireEvent.pointerDown(img, { clientX: 25, clientY: 10 });
		expect(screen.getByLabelText("新建标签页")).not.toBeNull();
		expect(screen.getByLabelText("关闭当前标签页")).not.toBeNull();
		fireEvent.change(screen.getByLabelText("当前标签网址"), {target: {value: "https://example.org/"}});
		fireEvent.submit(screen.getByLabelText("当前标签网址").closest("form")!);
		expect(sent).toContainEqual({type: "browser-human-navigate", id: "p1", url: "https://example.org/"});
		fireEvent.click(screen.getByLabelText("新建标签页"));
		expect(sent).toContainEqual({type: "browser-human-open", url: "about:blank"});
		fireEvent.click(screen.getByLabelText("关闭当前标签页"));
		expect(sent).toContainEqual({type: "browser-human-close", id: "p1"});

		fireEvent.keyDown(screen.getByLabelText("网页键盘输入"), {key: "PageDown"});
		expect(sent).toContainEqual({ type: "browser-input", id: "p1", kind: "key", key: "PageDown" });
		fireEvent.keyDown(screen.getByLabelText("网页键盘输入"), {key: "c", ctrlKey: true});
		expect(sent).toContainEqual({type: "browser-human-copy", id: "p1"});
        expect(sent).not.toContainEqual(expect.objectContaining({kind:"key",key:"c"}));
        fireEvent.paste(screen.getByLabelText("网页键盘输入"),{clipboardData:{getData:()=>"粘贴"}});
        expect(sent).toContainEqual({type:"browser-input",id:"p1",kind:"text",text:"粘贴"});
		const proxy = screen.getByLabelText("网页键盘输入");
		fireEvent.input(proxy, {target: {value: "中文"}});
		expect(sent).toContainEqual({ type: "browser-input", id: "p1", kind: "text", text: "中文" });
	});
});
