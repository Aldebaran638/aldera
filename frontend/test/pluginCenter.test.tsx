import {cleanup,fireEvent,render,screen,waitFor,within} from "@testing-library/react";
import {afterEach,describe,expect,test,vi} from "vitest";
import {resetRouteSnapshots} from "../src/store/routeSnapshot";
import type {LocalPluginCatalogEntry,PluginCatalogEntry,PluginDetail} from "../src/domain/plugins";
import {usePluginLayout} from "../src/store/pluginLayout";

const detail:PluginDetail={id:"clock",publisher:"example",name:"Clock",version:"1.0.0",digest:"a".repeat(64),permissions:["data:write"],
  service:{kind:"service",mode:"external",transport:"http",runtime:"remote",realtime:false,health:"/health"},
  tools:[{id:"set",description:"Set clock",effect:"write",permissions:["data:write"],granted:false}],entries:[],
  state:"disabled",remembered:false,missingEnvironment:[{code:"not-connected",message:"还没有连接到已有服务"}],data:{bytes:2048,files:2},
  logs:[{at:"2026-12-30T00:00:00.000Z",level:"info",message:"已安装版本 1.0.0"}],activity:[],
  actions:[{kind:"connect",label:"连接已有服务"},{kind:"uninstall",label:"卸载并保留数据"}]};
let list:PluginDetail[]=[detail];
const calls:unknown[]=[];
const boardMocks=vi.hoisted(()=>({
  catalog:[{id:"search",name:"搜索与网页阅读",description:"独立搜索与网页提取服务",status:"not-published",publisher:"aldebaran",requirements:["独立 search-gateway 服务"]}] as PluginCatalogEntry[],
  local:[
    {id:"terminal",name:"持久终端",description:"后台终端",publisher:"aldebaran",version:"0.1.0",sha256:"c".repeat(64),status:"available",requirements:["独立 terminal-gateway 私有 Socket"],source:"apps/terminal-gateway/aldera"},
    {id:"cockpit",name:"Cockpit 管理台",description:"独立管理台",publisher:"aldebaran",status:"missing",requirements:["已运行的 Cockpit 服务"],source:"apps/cockpit-gateway/aldera"},
    {id:"containers",name:"容器管理",description:"独立管理容器",publisher:"aldebaran",status:"invalid",requirements:["Docker 主机"],source:"apps/container-gateway/aldera"},
  ] as LocalPluginCatalogEntry[],
}));
vi.mock("../src/store/runtime",()=>({api:{
  plugins:async()=>({plugins:structuredClone(list)}),
  pluginCatalog:async()=>({catalog:structuredClone(boardMocks.catalog)}),
  localPluginCatalog:async()=>({packages:structuredClone(boardMocks.local)}),
  pluginAction:async(payload:Record<string,unknown>)=>{calls.push(payload);if(payload.action==="uninstall")list=[];return {plugins:structuredClone(list),...(list[0]?{plugin:structuredClone(list[0])}:{} )};},
}}));
vi.mock("../src/store/stores",()=>({notify:vi.fn()}));
const {default:Plugins}=await import("../src/screens/Plugins");
const baseBoard=structuredClone(boardMocks);
afterEach(()=>{cleanup();resetRouteSnapshots();calls.length=0;list=[detail];boardMocks.catalog=structuredClone(baseBoard.catalog);boardMocks.local=structuredClone(baseBoard.local);usePluginLayout.setState({prefs:{},order:{}});vi.clearAllMocks();});

describe("插件中心",()=>{
  test("已安装详情显示缺失环境、占用和日志，连接表单只提交一次",async()=>{
    render(<Plugins/>);
    const row=await screen.findByRole("button",{name:/Clock/});
    expect(screen.getByText(/2.0 KB/)).toBeTruthy();
    fireEvent.click(row);
    const dialog=await screen.findByRole("dialog",{name:"插件 Clock"});
    expect(dialog.textContent).toContain("还没有连接到已有服务");
    expect(dialog.textContent).toContain("已安装版本 1.0.0");
    expect(dialog.textContent).toContain("data:write");
    fireEvent.click(screen.getByRole("button",{name:"连接已有服务"}));
    fireEvent.change(screen.getByLabelText("服务地址"),{target:{value:"http://127.0.0.1:4321"}});
    fireEvent.change(screen.getByLabelText("访问令牌"),{target:{value:"fixture-secret-token"}});
    fireEvent.click(screen.getByRole("button",{name:"连接并检查"}));
    await waitFor(()=>expect(calls).toContainEqual({id:"clock",action:"connect",transport:"http",origin:"http://127.0.0.1:4321",token:"fixture-secret-token"}));
    expect(screen.getByRole("button",{name:"关闭插件详情"})).toBeTruthy();
    fireEvent.click(screen.getByRole("button",{name:"关闭插件详情"}));
  });

  test("AI 工具与页面入口分别授权/撤销，快捷图标可隐藏、收进加号与排序",async()=>{
    const entries=[
      {id:"compose",title:"输入入口",slot:"composer",page:"ui/clock.html",permissions:[],granted:false},
      {id:"plus",title:"加号入口",slot:"composer",page:"ui/clock.html",permissions:[],granted:false},
    ];
    list=[{...detail,entries,actions:[...detail.actions]}];
    render(<Plugins/>);
    fireEvent.click(await screen.findByRole("button",{name:/Clock/}));
    await screen.findByRole("dialog",{name:"插件 Clock"});
    fireEvent.click(screen.getByRole("button",{name:"允许 AI 使用"}));
    await waitFor(()=>expect(calls).toContainEqual({action:"grant-tool",id:"clock",tool:"set",approved:["data:write"]}));
    const rowA=screen.getByText("输入入口").closest(".plugin-decl-row") as HTMLElement;
    fireEvent.click(within(rowA).getByRole("button",{name:"显示入口"}));
    await waitFor(()=>expect(calls).toContainEqual({action:"grant-entry",id:"clock",entry:"compose",approved:[]}));
    fireEvent.click(within(rowA).getByRole("button",{name:"隐藏图标"}));
    expect(usePluginLayout.getState().prefs["clock.compose"]).toEqual({hidden:true});
    fireEvent.click(within(rowA).getByRole("button",{name:"显示图标"}));
    fireEvent.click(within(rowA).getByRole("button",{name:"收进加号"}));
    expect(usePluginLayout.getState().prefs["clock.compose"]).toEqual({plus:true});
    fireEvent.click(within(rowA).getByRole("button",{name:"输入入口 下移"}));
    expect(usePluginLayout.getState().order["clock.compose"]).toBe(1);
    const rowB=screen.getByText("加号入口").closest(".plugin-decl-row") as HTMLElement;
    expect(within(rowB).getByRole("button",{name:"加号入口 上移"})).toBeTruthy();
    fireEvent.click(screen.getByRole("button",{name:"关闭插件详情"}));
  });

  test("发现看板分开官方签名与本地包，只安装不授权",async()=>{
    render(<Plugins/>);
    await screen.findByRole("button",{name:/Clock/});
    fireEvent.click(screen.getByRole("button",{name:/发现/}));
    const official=screen.getByRole("region",{name:"官方签名目录"});
    const local=screen.getByRole("region",{name:"本地插件包"});
    expect(within(official).getByText("搜索与网页阅读")).toBeTruthy();
    expect(within(official).getByText("待发布")).toBeTruthy();
    expect(within(official).getByText(/0 个可安装 · 1 个未发布/)).toBeTruthy();
    expect(within(official).getByText(/独立 search-gateway 服务/)).toBeTruthy();
    expect(within(local).getByText("需获取插件")).toBeTruthy();
    expect(within(local).getByText("本地包不可用")).toBeTruthy();
    expect(within(local).getByText(/apps\/terminal-gateway\/aldera/)).toBeTruthy();
    fireEvent.click(within(local).getByRole("button",{name:"安装"}));
    await waitFor(()=>expect(calls).toContainEqual({action:"local-install",id:"terminal",digest:"c".repeat(64)}));
  });

  test("本地包与官方签名摘要一致时合并到官方栏，不再重复列出",async()=>{
    boardMocks.catalog=[{id:"terminal",name:"持久终端",description:"后台终端",status:"available",publisher:"aldebaran",version:"0.1.0",sha256:"c".repeat(64),requirements:["独立 terminal-gateway 私有 Socket"]}];
    boardMocks.local=[{id:"terminal",name:"持久终端",description:"后台终端",publisher:"aldebaran",version:"0.1.0",sha256:"c".repeat(64),status:"available",requirements:["独立 terminal-gateway 私有 Socket"],source:"apps/terminal-gateway/aldera"}];
    render(<Plugins/>);
    await screen.findByRole("button",{name:/Clock/});
    fireEvent.click(screen.getByRole("button",{name:/发现/}));
    const official=screen.getByRole("region",{name:"官方签名目录"});
    expect(within(official).getByRole("button",{name:"安装"})).toBeTruthy();
    expect(screen.queryByRole("region",{name:"本地插件包"})).toBeNull();
    expect(screen.getByText(/1 个接入包与官方签名版本一致/)).toBeTruthy();
  });

  test("有活动操作时先说明影响并选择取消或安全结束；清除数据另行确认",async()=>{
    list=[{...detail,activity:[{kind:"takeover",label:"网页接管"},{kind:"transfer",label:"文件传输"}],
      actions:[{kind:"disable",label:"停用"},{kind:"clear-data",label:"清除数据"},{kind:"uninstall",label:"卸载并保留数据"}]}];
    render(<Plugins/>);
    fireEvent.click(await screen.findByRole("button",{name:/Clock/}));
    const dialog=await screen.findByRole("dialog",{name:"插件 Clock"});
    await screen.findByText(/有 2 个进行中的操作/);
    expect(dialog.textContent).toContain("人工接管 · 网页接管");
    expect(dialog.textContent).toContain("文件传输 · 文件传输");
    fireEvent.click(screen.getByRole("button",{name:"停用"}));
    expect(calls.some(call=>(call as {action?:string}).action==="disable")).toBe(false);
    await screen.findByText(/结果未知且不重放/);
    fireEvent.click(screen.getByRole("button",{name:"取消进行中的操作"}));
    await waitFor(()=>expect(calls).toContainEqual({action:"disable",id:"clock",mode:"cancel"}));
    fireEvent.click(screen.getByRole("button",{name:"清除数据"}));
    expect(calls.some(call=>(call as {action?:string}).action==="clear-data")).toBe(false);
    fireEvent.click(screen.getByRole("button",{name:"确认清除数据"}));
    await waitFor(()=>expect(calls).toContainEqual({action:"clear-data",id:"clock"}));
    fireEvent.click(screen.getByRole("button",{name:"关闭插件详情"}));
  });

  test("导入本地接入包提交原始文件内容；卸载需确认",async()=>{
    render(<Plugins/>);
    await screen.findByRole("button",{name:/Clock/});
    const input=screen.getByLabelText("导入本地接入包") as HTMLInputElement;
    const file=new File(['[["plugin.json","x"]]'],"clock.json",{type:"application/json"});
    Object.defineProperty(input,"files",{value:[file],configurable:true});
    fireEvent.change(input);
    await waitFor(()=>expect(calls.some(call=>{const item=call as {action?:string;filename?:string;data?:string};return item.action==="install"&&item.filename==="clock.json"&&item.data===btoa('[["plugin.json","x"]]');})).toBe(true));
    fireEvent.click(screen.getByRole("button",{name:/Clock/}));
    fireEvent.click(await screen.findByRole("button",{name:"卸载并保留数据"}));
    expect(calls.some(call=>(call as {action?:string}).action==="uninstall")).toBe(false);
    fireEvent.click(screen.getByRole("button",{name:"确认卸载"}));
    await waitFor(()=>expect(calls).toContainEqual({action:"uninstall",id:"clock",mode:"safe"}));
  });
});
