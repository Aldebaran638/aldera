import {act,cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {afterEach,expect,test,vi} from "vitest";
import {useOverlayStore} from "../src/store/stores";

const send=vi.fn();
vi.mock("../src/store/runtime",()=>({
  api:{pluginPage:vi.fn(async()=>({title:"浏览器",html:"<p>fixture browser</p>"}))},
  send:(...args:unknown[])=>send(...args),
}));
const {BrowserPluginPage}=await import("../src/components/plugins/BrowserPluginPage");
const page={plugin:"browser",entry:"browser",title:"浏览器",slot:"composer" as const,bridge:"browser-session" as const};
afterEach(()=>{cleanup();send.mockReset();useOverlayStore.setState({browserPages:[],browserActiveId:undefined,browserController:"ai",browserFrame:undefined,browserError:undefined});vi.unstubAllGlobals();});

test("浏览器插件页面桥接状态、画面、输入、剪贴板与关闭，不暴露凭据",async()=>{
  const posted:unknown[]=[];const ports:MessagePort[]=[];
  vi.stubGlobal("MessageChannel",class {
    port1={onmessage:null as ((event:MessageEvent)=>void)|null,postMessage:(msg:unknown)=>{posted.push(msg);},close:vi.fn()};
    port2={};
    constructor(){ports.push(this.port1 as unknown as MessagePort);}
  });
  Object.defineProperty(navigator,"clipboard",{configurable:true,value:{readText:vi.fn(async()=>"clipboard text")}});
  const close=vi.fn();
  render(<BrowserPluginPage page={page} onClose={close}/>);
  await waitFor(()=>expect(screen.getByTitle("浏览器")).toBeTruthy());
  expect(send).toHaveBeenCalledWith({type:"browsers"});
  expect(send).toHaveBeenCalledWith({type:"browser-subscribe"});
  const iframe=screen.getByTitle("浏览器") as HTMLIFrameElement;
  const postSpy=vi.spyOn(iframe.contentWindow!,"postMessage").mockImplementation(()=>{});
  fireEvent.load(iframe);
  expect(postSpy).toHaveBeenCalledWith("aldera:page:v1","*",[{}]);
  act(()=>{ports[0]!.onmessage!(new MessageEvent("message",{data:{type:"bridge-ready"}}));});
  await waitFor(()=>expect(posted.some(item=>(item as {type?:string}).type==="state")).toBe(true));
  act(()=>{useOverlayStore.setState({browserPages:[{id:"p1",url:"https://example.test/",title:"Example",active:true}],browserActiveId:"p1"});});
  await waitFor(()=>{
    const state=posted.map(item=>item as {type?:string;state?:{pages?:{id:string}[]}}).filter(item=>item.type==="state").at(-1);
    expect(state?.state?.pages?.[0]?.id).toBe("p1");
  });
  act(()=>{useOverlayStore.setState({browserFrame:"ZmFrZQ==",browserController:"self"});});
  await waitFor(()=>expect(posted).toContainEqual({type:"frame",data:"ZmFrZQ=="}));
  act(()=>{ports[0]!.onmessage!(new MessageEvent("message",{data:{type:"browser-command",message:{type:"browser-takeover"}}}));});
  expect(send).toHaveBeenCalledWith({type:"browser-takeover"});
  send.mockClear();
  act(()=>{ports[0]!.onmessage!(new MessageEvent("message",{data:{type:"browser-command",message:{type:"browsers"}}}));});
  expect(send).not.toHaveBeenCalled();
  act(()=>{ports[0]!.onmessage!(new MessageEvent("message",{data:{type:"clipboard-read"}}));});
  await waitFor(()=>expect(posted).toContainEqual({type:"paste-text",text:"clipboard text"}));
  const serialized=JSON.stringify(posted);
  expect(serialized).not.toMatch(/token|secret|credential/i);
  act(()=>{ports[0]!.onmessage!(new MessageEvent("message",{data:{type:"close-request"}}));});
  await waitFor(()=>expect(close).toHaveBeenCalled());
  cleanup();
  expect(send).toHaveBeenCalledWith({type:"browser-unsubscribe"});
});
