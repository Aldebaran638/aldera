// 输入框上下键历史：像终端一样首行 ↑ 翻旧、末行 ↓ 回草稿，历史来自当前会话服务端，保留草稿、光标与指令模式。
import {act,cleanup,fireEvent,render,waitFor} from "@testing-library/react";
import {afterEach,beforeEach,describe,expect,test,vi} from "vitest";

const sent:unknown[]=[];
let historyEntries:{text:string;bang:0|1|2}[]=[];
vi.mock("../src/store/runtime",()=>({
  send:(message:unknown)=>{sent.push(message);return true;},
  submitPrompt:(_file:string,queue?:"steer"|"followUp")=>{sent.push({type:"prompt",queue});},
  refreshSession:()=>{sent.push({type:"refresh"});},
  api:{fileUrl:()=>"",sessionTools:async()=>({skills:{skills:[]}}),inputHistory:async()=>({entries:historyEntries})},
}));

const {Composer}=await import("../src/features/composer/Composer");
const {setDraft,useAuthStore,useChatStore,useComposerStore,useOverlayStore}=await import("../src/store/stores");
const {useDelivery}=await import("../src/store/delivery");

const file="/tmp/history-session.jsonl";
const draft=()=>useComposerStore.getState().drafts[file]!;
const press=(el:Element,key:string,options:Record<string,unknown>={})=>fireEvent.keyDown(el,{key,...options});
async function setup(text="",bang:0|1|2=0){
  setDraft(file,{text,files:[],bang});
  useChatStore.setState({session:{open:true,sessionTitle:"t",streaming:false,compacting:false,model:null,permissionMode:"ask",contextUsage:null,drift:false},chat:{items:[],queue:{steering:[],followUp:[]},streaming:false,serial:0}});
  const {container}=render(<Composer sessionFile={file}/>);
  await act(async()=>{await Promise.resolve();});
  return container.querySelector<HTMLTextAreaElement>("#chat-input")!;
}

beforeEach(()=>{
  sent.length=0;
  historyEntries=[];
  useAuthStore.setState({connection:"online"});
  useComposerStore.setState({drafts:{}});
  useChatStore.setState({bashRunning:false,plan:false,sent:0});
  useOverlayStore.setState({image:undefined});
  useDelivery.setState({[file]:undefined});
});
afterEach(cleanup);

describe("终端式输入历史", () => {
  test("首行 ↑ 往前翻，↓ 翻回未发送的草稿并恢复指令模式与光标", async () => {
    historyEntries=[{text:"较旧的消息",bang:0},{text:"较新的消息",bang:1}];
    const input=await setup("正在写的草稿",2);
    input.focus();
    input.setSelectionRange(0,0);
    press(input,"ArrowUp");
    expect(draft().text).toBe("较新的消息");
    expect(draft().bang).toBe(1);
    press(input,"ArrowUp");
    expect(draft().text).toBe("较旧的消息");
    press(input,"ArrowUp");
    expect(draft().text).toBe("较旧的消息");
    press(input,"ArrowDown");
    expect(draft().text).toBe("较新的消息");
    press(input,"ArrowDown");
    expect(draft().text).toBe("正在写的草稿");
    expect(draft().bang).toBe(2);
    await waitFor(()=>expect(input.selectionStart).toBe(0));
  });

  test("多行输入只在首行 ↑、末行 ↓ 才翻历史", async () => {
    historyEntries=[{text:"旧消息",bang:0}];
    const input=await setup("第一行\n第二行");
    input.focus();
    input.setSelectionRange(input.value.length,input.value.length);
    press(input,"ArrowUp");
    expect(draft().text).toBe("第一行\n第二行");
    input.setSelectionRange(0,0);
    press(input,"ArrowUp");
    expect(draft().text).toBe("旧消息");
  });

  test("多行历史条目的末行 ↓ 回到草稿，非首行 ↑ 不继续翻旧", async () => {
    historyEntries=[{text:"更旧\n两行消息",bang:0},{text:"最新消息",bang:0}];
    const input=await setup("草稿",0);
    input.focus();
    input.setSelectionRange(0,0);
    press(input,"ArrowUp");
    expect(draft().text).toBe("最新消息");
    press(input,"ArrowUp");
    expect(draft().text).toBe("更旧\n两行消息");
    expect(input.selectionStart).toBe(input.value.length);
    // 光标落在多行条目末尾（非首行）：↑ 留给光标移动，不跳到更旧记录。
    press(input,"ArrowUp");
    expect(draft().text).toBe("更旧\n两行消息");
    press(input,"ArrowDown");
    expect(draft().text).toBe("最新消息");
    press(input,"ArrowDown");
    expect(draft().text).toBe("草稿");
  });

  test("有选区或带修饰键时不翻历史", async () => {
    historyEntries=[{text:"历史",bang:0}];
    const input=await setup("abc");
    input.focus();
    input.setSelectionRange(0,1);
    press(input,"ArrowUp");
    expect(draft().text).toBe("abc");
    input.setSelectionRange(0,0);
    press(input,"ArrowUp",{ctrlKey:true});
    press(input,"ArrowUp",{shiftKey:true});
    expect(draft().text).toBe("abc");
  });

  test("@ 候选面板打开时上下键仍归面板", async () => {
    historyEntries=[{text:"历史",bang:0}];
    const input=await setup();
    fireEvent.change(input,{target:{value:"@",selectionStart:1,selectionEnd:1}});
    press(input,"ArrowUp");
    expect(draft().text).toBe("@");
  });

  test("没有历史时上下键不拦截，正常保留输入", async () => {
    const input=await setup("普通输入");
    press(input,"ArrowUp");
    press(input,"ArrowDown");
    expect(draft().text).toBe("普通输入");
  });

  test("重新挂载后仍能从服务端历史翻到已发送消息", async () => {
    historyEntries=[{text:"上次发过的",bang:0}];
    const first=await setup();
    first.remove();
    const input=await setup();
    press(input,"ArrowUp");
    expect(draft().text).toBe("上次发过的");
  });

  test("发送时结束浏览状态，下一次 ↑ 从最新历史重新开始", async () => {
    historyEntries=[{text:"旧消息",bang:0},{text:"新消息",bang:0}];
    const input=await setup("草稿");
    input.setSelectionRange(0,0);
    press(input,"ArrowUp");
    press(input,"ArrowUp");
    expect(draft().text).toBe("旧消息");
    press(input,"Enter",{ctrlKey:true});
    expect(sent).toContainEqual({type:"prompt",queue:undefined});
    act(()=>useComposerStore.setState({drafts:{[file]:{text:"",files:[],bang:0}}}));
    input.setSelectionRange(0,0);
    press(input,"ArrowUp");
    expect(draft().text).toBe("新消息");
  });

  test("发送成功后重新拉取历史，新消息出现在最新一条", async () => {
    historyEntries=[{text:"旧消息",bang:0}];
    const input=await setup("");
    input.setSelectionRange(0,0);
    press(input,"ArrowUp");
    expect(draft().text).toBe("旧消息");
    press(input,"ArrowDown");
    expect(draft().text).toBe("");
    historyEntries=[{text:"旧消息",bang:0},{text:"刚发出的消息",bang:0}];
    await act(async()=>{
      useChatStore.setState(s=>({sent:s.sent+1}));
      await Promise.resolve();
    });
    input.setSelectionRange(0,0);
    press(input,"ArrowUp");
    expect(draft().text).toBe("刚发出的消息");
  });
});
