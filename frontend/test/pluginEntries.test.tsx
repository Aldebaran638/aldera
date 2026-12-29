import {cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {afterEach,describe,expect,test,vi} from "vitest";
import type {PluginEntry} from "../src/domain/plugins";

vi.mock("../src/store/runtime",()=>({
  api:{pluginPage:vi.fn(async()=>({title:"Clock settings",html:"<p>hello</p>"}))},
  send:vi.fn(),navigate:vi.fn(),
}));
const {PluginEntriesProvider,PluginSlot}=await import("../src/components/plugins/PluginEntries");
const {SessionInbox}=await import("../src/components/inbox/SessionInbox");

const entries:PluginEntry[]=[
  {plugin:"clock",entry:"page",title:"Clock 应用",slot:"apps"},
  {plugin:"clock",entry:"compose",title:"Clock 输入",slot:"composer"},
  {plugin:"clock",entry:"plus",title:"Clock 加号",slot:"plus"},
  {plugin:"clock",entry:"settings",title:"Clock 设置",slot:"settings"},
  {plugin:"clock",entry:"inbox",title:"Clock 收件",slot:"inbox"},
  {plugin:"clock",entry:"notice",title:"Clock 通知",slot:"notification"},
];
afterEach(()=>{cleanup();vi.clearAllMocks();});

describe("统一插件入口",()=>{
  test("每个槽位只渲染自己登记的入口，宿主控制图标和样式，打开走沙箱浮层",async()=>{
    render(<PluginEntriesProvider entries={entries}>
      <PluginSlot slot="apps"/>
      <PluginSlot slot="composer" iconOnly className="ct-btn plugin-slot-btn"/>
      <PluginSlot slot="plus" className="popover-row"/>
      <PluginSlot slot="settings"/>
      <PluginSlot slot="inbox" className="inbox-item"/>
      <PluginSlot slot="notification" className="inbox-item"/>
    </PluginEntriesProvider>);
    expect(screen.getByRole("button",{name:"Clock 应用"})).toBeTruthy();
    const composer=screen.getByRole("button",{name:"Clock 输入"});
    expect(composer.className).toContain("ct-btn");
    expect(composer.textContent).toBe("");
    expect(screen.getByRole("button",{name:"Clock 加号"}).className).toContain("popover-row");
    expect(screen.getByRole("button",{name:"Clock 设置"})).toBeTruthy();
    expect(screen.getByRole("button",{name:"Clock 收件"})).toBeTruthy();
    fireEvent.click(screen.getByRole("button",{name:"Clock 通知"}));
    const dialog=await screen.findByRole("dialog",{name:"Clock 通知"});
    await waitFor(()=>expect(dialog.querySelector("iframe")).toBeTruthy());
    expect(dialog.textContent).toContain("Clock 通知 · clock");
    fireEvent.click(screen.getByRole("button",{name:"关闭插件"}));
  });

  test("收件箱保留原生待办项并追加插件与完成通知分组",async()=>{
    render(<PluginEntriesProvider entries={entries}>
      <SessionInbox sessionFile="x" close={()=>{}} tasks={()=>{}} terminal={()=>{}}/>
    </PluginEntriesProvider>);
    expect(await screen.findByText("会话待办")).toBeTruthy();
    expect(screen.getByText("需要你决定 · 0")).toBeTruthy();
    expect(screen.getByText("后台问题 · 0")).toBeTruthy();
    expect(screen.getByText("插件")).toBeTruthy();
    expect(screen.getByText("完成通知")).toBeTruthy();
    expect(screen.getByRole("button",{name:"Clock 收件"})).toBeTruthy();
    expect(screen.getByRole("button",{name:"Clock 通知"})).toBeTruthy();
  });

  test("没有登记时宿主原入口仍在，不产生空插件分组",async()=>{
    render(<PluginEntriesProvider entries={[]}>
      <PluginSlot slot="composer"/>
      <SessionInbox sessionFile="x" close={()=>{}} tasks={()=>{}} terminal={()=>{}}/>
    </PluginEntriesProvider>);
    expect(await screen.findByText("会话待办")).toBeTruthy();
    expect(screen.queryByText("插件")).toBeNull();
    expect(screen.queryByText("完成通知")).toBeNull();
  });
});
