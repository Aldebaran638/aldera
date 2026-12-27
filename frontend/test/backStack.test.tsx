// 统一返回栈契约：逐层关闭、busy 拦截、栈清空、路由回退与上一页轻量快照。
import {act, cleanup, fireEvent, render, screen} from "@testing-library/react";
import {useState} from "react";
import {afterEach, describe, expect, test, vi} from "vitest";
import {ModalSheet} from "../src/components/overlays/ModalSheet";
import {ChoiceSheet} from "../src/components/overlays/ChoiceSheet";
import {ConfirmSheet} from "../src/components/overlays/ConfirmSheet";
import {Popover} from "../src/components/overlays/Popover";
import {PullUpTray} from "../src/components/overlays/PullUpTray";
import {Lightbox} from "../src/components/overlays/Lightbox";
import {backStackSize, handleBack, resetBackLayers, setBackRouteHandler} from "../src/components/overlays/backStack";
import {captureRouteScroll, restoreRouteScroll, useRouteState} from "../src/store/routeSnapshot";

afterEach(() => {
  cleanup();
  act(() => { resetBackLayers(); });
  setBackRouteHandler(() => "exit");
  vi.restoreAllMocks();
});

describe("统一返回栈", () => {
  test("嵌套浮层严格后进先出：选择层 → 外层面板", () => {
    vi.useFakeTimers();
    try {
      const outer = vi.fn();
      const choice = vi.fn();
      render(<ModalSheet open onClose={outer} label="外层面板">
        <ChoiceSheet title="选项" value="" options={[{value: "a", label: "A"}]} onPick={() => {}} onClose={choice}/>
      </ModalSheet>);
      expect(backStackSize()).toBe(2);
      act(() => { expect(handleBack()).toBe("consumed"); });
      expect(backStackSize()).toBe(1);
      act(() => { expect(handleBack()).toBe("consumed"); });
      expect(backStackSize()).toBe(0);
      // 两次返回分别落在内层 ChoiceSheet 的退场与外层 ModalSheet 的关闭上。
      act(() => { vi.advanceTimersByTime(260); });
      expect(choice).toHaveBeenCalledTimes(1);
      expect(outer).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });

  test("页面 B 上叠 ModalSheet 与 ChoiceSheet：连续四次返回严格按 Choice → Modal → 路由 → exit", () => {
    vi.useFakeTimers();
    try {
      const order: string[] = [];
      setBackRouteHandler(() => { order.push("route"); return "route"; });
      const choice = vi.fn(() => order.push("choice"));
      const outer = vi.fn(() => order.push("outer"));
      render(<ModalSheet open onClose={outer} label="任务面板">
        <ChoiceSheet title="依赖" value="" options={[{value: "a", label: "A"}]} onPick={() => {}} onClose={choice}/>
      </ModalSheet>);
      const results: string[] = [];
      act(() => { results.push(window.__piHandleBack?.() ?? "exit"); });
      act(() => { vi.advanceTimersByTime(260); });
      act(() => { results.push(window.__piHandleBack?.() ?? "exit"); });
      act(() => { results.push(window.__piHandleBack?.() ?? "exit"); });
      setBackRouteHandler(() => { order.push("exit"); return "exit"; });
      act(() => { results.push(window.__piHandleBack?.() ?? "exit"); });
      expect(results).toEqual(["consumed", "consumed", "route", "exit"]);
      expect(order).toEqual(["choice", "outer", "route", "exit"]);
      expect(backStackSize()).toBe(0);
    } finally { vi.useRealTimers(); }
  });

  test("ConfirmSheet busy=true 时返回被拦截，不误关", () => {
    const close = vi.fn();
    const confirm = vi.fn();
    render(<ConfirmSheet open busy title="删除" summary={[]} confirmLabel="删除" onClose={close} onConfirm={confirm}/>);
    act(() => { expect(handleBack()).toBe("consumed"); });
    expect(close).not.toHaveBeenCalled();
    expect(backStackSize()).toBe(1);
  });

  test("五类浮层底座自动入栈，卸载后栈归零", () => {
    const view = render(<>
      <ModalSheet open onClose={() => {}} label="面板"><p>一</p></ModalSheet>
      <Popover open onClose={() => {}} label="菜单"><span>二</span></Popover>
      <PullUpTray onClose={() => {}} label="托盘">三</PullUpTray>
      <Lightbox onClose={() => {}} label="图片">四</Lightbox>
    </>);
    expect(backStackSize()).toBe(4);
    view.unmount();
    expect(backStackSize()).toBe(0);

    function DrawerLike() {
      const [open, setOpen] = useState(true);
      return <ModalSheet open={open} onClose={() => setOpen(false)} label="抽屉"><button onClick={() => setOpen(false)}>关闭</button></ModalSheet>;
    }
    const drawer = render(<DrawerLike/>);
    expect(backStackSize()).toBe(1);
    fireEvent.click(screen.getByText("关闭"));
    expect(backStackSize()).toBe(0);
    drawer.unmount();
  });

  test("点遮罩或主动跳页清理全部浮层，无残留幽灵层", () => {
    function Panel() {
      const [open, setOpen] = useState(true);
      return <ModalSheet open={open} onClose={() => setOpen(false)} label="面板">
        <button onClick={() => setOpen(false)}>主动关闭</button>
      </ModalSheet>;
    }
    render(<Panel/>);
    fireEvent.click(document.querySelector(".overlay")!);
    expect(backStackSize()).toBe(0);

    render(<Popover open onClose={() => {}} label="菜单"><span>项</span></Popover>);
    expect(backStackSize()).toBe(1);
    const sentinelEntry = !!window.history.state?.__piBackSentinel;
    act(() => { expect(resetBackLayers()).toBe(sentinelEntry); });
    expect(backStackSize()).toBe(0);
  });

  test("路由回退与根页退出：__piHandleBack 返回 route / exit", () => {
    const route = vi.fn(() => "route" as const);
    setBackRouteHandler(route);
    act(() => { expect(window.__piHandleBack?.()).toBe("route"); });
    expect(route).toHaveBeenCalledTimes(1);
    setBackRouteHandler(() => "exit");
    act(() => { expect(window.__piHandleBack?.()).toBe("exit"); });
  });

  test("浏览器 Esc 统一关闭顶层，且尊重已被子层处理的默认事件", () => {
    const outer = vi.fn();
    const pop = vi.fn();
    render(<>
      <ModalSheet open onClose={outer} label="面板"><p>一</p></ModalSheet>
      <Popover open onClose={pop} label="菜单"><span>二</span></Popover>
    </>);
    act(() => { fireEvent.keyDown(document, {key: "Escape"}); });
    expect(pop).toHaveBeenCalledTimes(1);
    expect(outer).not.toHaveBeenCalled();
    const handled = new KeyboardEvent("keydown", {key: "Escape", cancelable: true});
    handled.preventDefault();
    act(() => { document.dispatchEvent(handled); });
    expect(outer).not.toHaveBeenCalled();
  });
});

describe("路由轻量快照", () => {
  test("按路由恢复主滚动位置", () => {
    const original = window.requestAnimationFrame;
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { callback(0); return 0; });
    try {
      const main = document.createElement("main");
      main.id = "screen-a";
      main.scrollTop = 180;
      document.body.append(main);
      const route = {screen: "home"} as const;
      captureRouteScroll(route);
      main.scrollTop = 0;
      restoreRouteScroll(route);
      expect(main.scrollTop).toBe(180);
      main.remove();
    } finally {
      vi.stubGlobal("requestAnimationFrame", original);
    }
  });

  test("筛选/Tab 状态按路由记住，重新挂载后恢复", () => {
    window.history.replaceState(null, "", "#/network");
    function Filter() {
      const [tab, setTab] = useRouteState<"own" | "global">("test-filter", "global");
      return <button onClick={() => setTab("own")}>{tab}</button>;
    }
    const first = render(<Filter/>);
    expect(screen.getByRole("button").textContent).toBe("global");
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByRole("button").textContent).toBe("own");
    first.unmount();
    render(<Filter/>);
    expect(screen.getByRole("button").textContent).toBe("own");
    window.history.replaceState(null, "", "#/home");
  });
});
