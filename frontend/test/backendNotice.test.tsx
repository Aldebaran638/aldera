// 后端维护公告与同步胶囊：离线=重启中、恢复=已恢复、切换帧=已发起；同步中是居中胶囊而非裸文字。
import {act,cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {afterEach,beforeEach,describe,expect,test,vi} from "vitest";
import {BackendNotice} from "../src/features/navigation/BackendNotice";
import {CachedShellNotice} from "../src/features/navigation/CachedShellNotice";
import {SyncCapsule} from "../src/features/navigation/SyncCapsule";

const {useAuthStore,useNavigationStore}=await import("../src/store/stores");
const CACHED_MARKER='meta[name="aldera-cached-shell"]';
const removeMarker=()=>document.head.querySelector(CACHED_MARKER)?.remove();

beforeEach(()=>{
  removeMarker();
  useAuthStore.setState({connection:"online"});
  useNavigationStore.setState({backendSwitchAt:undefined});
});
afterEach(()=>{cleanup();removeMarker();vi.clearAllMocks();});

describe("后端维护公告",()=>{
  test("连接中断显示重启中，恢复后显示已恢复",async()=>{
    render(<BackendNotice/>);
    expect(screen.queryByRole("status")).toBeNull();
    act(()=>useAuthStore.setState({connection:"offline"}));
    await waitFor(()=>expect(screen.getByText("后端重启中")).toBeTruthy());
    expect(screen.getByText(/restart · 0s/)).toBeTruthy();
    act(()=>useAuthStore.setState({connection:"online"}));
    await waitFor(()=>expect(screen.getByText("后端已恢复")).toBeTruthy());
    fireEvent.click(screen.getByRole("button",{name:"关闭"}));
    await waitFor(()=>expect(screen.queryByText("后端已恢复")).toBeNull());
  });

  test("切换后端错误帧先显示已发起 restart，收起可关",async()=>{
    render(<BackendNotice/>);
    act(()=>useNavigationStore.setState({backendSwitchAt:Date.now()}));
    await waitFor(()=>expect(screen.getByText("已发起 restart")).toBeTruthy());
    expect(screen.getByText("即将切服")).toBeTruthy();
    fireEvent.click(screen.getByRole("button",{name:"收起"}));
    await waitFor(()=>expect(screen.queryByText("已发起 restart")).toBeNull());
  });
});

describe("离线缓存页提示",()=>{
  test("没有缓存标记时不渲染提示",()=>{
    const {container}=render(<CachedShellNotice/>);
    expect(container.firstChild).toBeNull();
  });

  test("缓存标记显示离线缓存浮层，可手动收起",async()=>{
    useAuthStore.setState({connection:"offline"});
    document.head.insertAdjacentHTML("beforeend",'<meta name="aldera-cached-shell" content="1">');
    render(<CachedShellNotice/>);
    expect(screen.getByText("离线缓存页")).toBeTruthy();
    expect(screen.getByText(/上次快照/)).toBeTruthy();
    expect(screen.getByRole("button",{name:"刷新"})).toBeTruthy();
    fireEvent.click(screen.getByRole("button",{name:"关闭离线提示"}));
    await waitFor(()=>expect(screen.queryByText("离线缓存页")).toBeNull());
  });

  test("恢复在线后切到已恢复在线并自动消失",async()=>{
    useAuthStore.setState({connection:"offline"});
    document.head.insertAdjacentHTML("beforeend",'<meta name="aldera-cached-shell" content="1">');
    render(<CachedShellNotice/>);
    expect(screen.getByText("离线缓存页")).toBeTruthy();
    act(()=>useAuthStore.setState({connection:"online"}));
    await waitFor(()=>expect(screen.getByText("已恢复在线")).toBeTruthy());
    expect(screen.queryByRole("button",{name:"刷新"})).toBeNull();
    await waitFor(()=>expect(screen.queryByText("已恢复在线")).toBeNull(),{timeout:2500});
  });
});

describe("同步会话胶囊",()=>{
  test("同步中显示吉祥物加载态与短文案",()=>{
    const {container}=render(<SyncCapsule onRetry={()=>{}}/>);
    expect(screen.getByText("正在同步会话")).toBeTruthy();
    expect(container.querySelector(".sync-capsule")).not.toBeNull();
    expect(container.querySelector("canvas")).not.toBeNull();
  });

  test("失败时胶囊显示错误与重试",()=>{
    const retry=vi.fn();
    render(<SyncCapsule problem="会话连接未就绪" onRetry={retry}/>);
    expect(screen.getByText("会话连接未就绪")).toBeTruthy();
    fireEvent.click(screen.getByRole("button",{name:"重试"}));
    expect(retry).toHaveBeenCalled();
  });
});
