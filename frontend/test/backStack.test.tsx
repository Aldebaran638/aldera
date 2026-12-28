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
import {BackButton} from "../src/components/overlays/BackButton";
import {backStackSize, consumePopState, handleBack, isSentinelPopInFlight, resetBackLayers, setBackRouteHandler, takeSentinelReuse} from "../src/components/overlays/backStack";
import {captureRouteScroll, restoreRouteScroll, useRouteState} from "../src/store/routeSnapshot";

afterEach(() => {
  cleanup();
  act(() => { resetBackLayers(); if (isSentinelPopInFlight()) consumePopState(); });
  setBackRouteHandler(() => "exit");
  window.history.replaceState(null, "", window.location.href);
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

  test("关闭最后一层后立即跳页：取消待执行的哨兵回退，不留异步 popstate 竞态", () => {
    vi.useFakeTimers();
    try {
      const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
      const view = render(<ModalSheet open onClose={() => {}} label="面板"><p>内容</p></ModalSheet>);
      expect(window.history.state?.__piBackSentinel).toBe(true);
      view.unmount();
      expect(takeSentinelReuse()).toBe(true);
      act(() => { vi.advanceTimersByTime(20); });
      expect(back).not.toHaveBeenCalled();
      back.mockRestore();
    } finally { vi.useRealTimers(); }
  });

  test("哨兵回退在途时暴露 in-flight 状态，popstate 消费后复位", () => {
    vi.useFakeTimers();
    try {
      const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
      const view = render(<ModalSheet open onClose={() => {}} label="面板"><p>内容</p></ModalSheet>);
      view.unmount();
      expect(isSentinelPopInFlight()).toBe(false);
      act(() => { vi.advanceTimersByTime(1); });
      expect(isSentinelPopInFlight()).toBe(true);
      act(() => { expect(consumePopState()).toBe(true); });
      expect(isSentinelPopInFlight()).toBe(false);
      back.mockRestore();
    } finally { vi.useRealTimers(); }
  });

  test("BackButton 与系统返回共用 handleBack：有浮层只关浮层，有上一页只回退，无历史才走兜底", () => {
    const fallback = vi.fn();
    const view = render(<ModalSheet open onClose={() => {}} label="浮层"><p>内容</p></ModalSheet>);
    view.unmount();
    setBackRouteHandler(() => "route");
    const {unmount} = render(<BackButton label="返回" fallback={fallback}/>);
    fireEvent.click(screen.getByLabelText("返回"));
    expect(fallback).not.toHaveBeenCalled();
    unmount();
    setBackRouteHandler(() => "exit");
    render(<BackButton label="返回" fallback={fallback}/>);
    fireEvent.click(screen.getByLabelText("返回"));
    expect(fallback).toHaveBeenCalledTimes(1);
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

  test("滚动恢复重试期间用户开始滑动就立刻停止，不再把页面拉回旧位置", () => {
    const queued = new Map<number, FrameRequestCallback>();
    let serial = 0;
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { queued.set(++serial, callback); return serial; });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => { queued.delete(id); });
    try {
      const main = document.createElement("main");
      main.id = "screen-restore-cancel";
      let limit = 600;
      let top = 0;
      Object.defineProperty(main, "scrollTop", { configurable: true, get: () => top, set: (value: number) => { top = Math.min(Math.max(0, value), limit); } });
      document.body.append(main);
      const route = { screen: "ports" } as const;
      main.scrollTop = 300;
      captureRouteScroll(route);
      limit = 100;
      top = 0;
      restoreRouteScroll(route);
      expect(queued.size).toBe(1);
      act(() => { fireEvent.pointerDown(window); });
      expect(queued.size).toBe(0);
      top = 40;
      for (const callback of [...queued.values()]) callback(0);
      expect(top).toBe(40);
      main.remove();
    } finally {
      vi.unstubAllGlobals();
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
