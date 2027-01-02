// 用户消息原地编辑：打开输入框、保存调用接口、取消/出错保留编辑框、忙时禁用、附件提示不当成正文。
import {act,cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {afterEach,beforeEach,describe,expect,test,vi} from "vitest";

const editMessage=vi.fn(async()=>({ok:true as const}));
vi.mock("../src/store/runtime",()=>({
  send:vi.fn(()=>true),
  api:{editMessage,fileUrl:()=>"",fileStatus:async()=>({status:200,ok:true}),sessionTools:async()=>({skills:{skills:[]}})},
}));

const {UserMessage}=await import("../src/features/chat/ChatCards");
const {useAuthStore,useChatStore}=await import("../src/store/stores");

const file="/tmp/edit-session.jsonl";
const item=(over:Partial<Extract<import("../src/domain/chatModel").ChatItem,{kind:"user"}>>={})=>({
  id:"history:h1",historyId:"h1",kind:"user" as const,text:"原文",images:[],...over,
});

beforeEach(()=>{
  editMessage.mockClear();
  useAuthStore.setState({connection:"online"});
  useChatStore.setState({session:{open:true,sessionTitle:"t",streaming:false,compacting:false,model:null,permissionMode:"ask",contextUsage:null,drift:false},chat:{items:[],queue:{steering:[],followUp:[]},streaming:false,serial:0},bashRunning:false});
});
afterEach(cleanup);

describe("用户消息编辑", () => {
  test("时间在复制左边，复制在编辑左边；复制只带用户文字不带文件提示", async () => {
    const writeText=vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText}});
    const stamp=new Date(2026,0,2,9,5).getTime();
    const {container}=render(<UserMessage item={item({text:"看这个\n\n📎 用户上传了文件 uploads/a.txt,请读取处理。",timestamp:stamp})} sessionFile={file}/>);
    const tools=container.querySelector(".user-tools")!;
    expect([...tools.children].map(node=>node.tagName)).toEqual(["TIME","BUTTON","BUTTON"]);
    expect(tools.children[0]?.classList.contains("user-time")).toBe(true);
    expect(tools.querySelector(".user-time")?.textContent).toBe("2026-01-02 09:05");
    const buttons=[...tools.querySelectorAll("button")];
    expect(buttons.map(button=>button.getAttribute("aria-label"))).toEqual(["复制这条消息","编辑这条消息"]);
    fireEvent.click(buttons[0]!);
    await waitFor(()=>expect(writeText).toHaveBeenCalledWith("看这个"));
  });

  test("触屏点气泡展开/收起操作条，点别处收起；桌面悬停不靠点击固定", () => {
    const original=window.matchMedia;
    const {container}=render(<UserMessage item={item({timestamp:Date.now()})} sessionFile={file}/>);
    const row=container.querySelector(".user-row")!;
    expect(row.getAttribute("data-tools")).toBeNull();
    fireEvent.click(container.querySelector(".msg-user")!);
    expect(row.getAttribute("data-tools")).toBe("shown");
    fireEvent.pointerDown(document.body);
    expect(row.getAttribute("data-tools")).toBeNull();
    window.matchMedia=vi.fn().mockReturnValue({matches:true,media:"(hover: hover)",addEventListener:vi.fn(),removeEventListener:vi.fn()});
    try{
      fireEvent.click(container.querySelector(".msg-user")!);
      expect(row.getAttribute("data-tools")).toBeNull();
    }finally{window.matchMedia=original;}
  });

  test("编辑按钮在气泡外面", () => {
    const {container}=render(<UserMessage item={item()} sessionFile={file}/>);
    const bubble=container.querySelector(".msg-user")!;
    expect(bubble.querySelector('button[aria-label="编辑这条消息"]')).toBeNull();
    expect(container.querySelector('.user-row > .msg-tools.user-tools button[aria-label="编辑这条消息"]')).not.toBeNull();
  });

  test("点编辑原地打开输入框，保存调用接口并退出编辑", async () => {
    render(<UserMessage item={item()} sessionFile={file}/>);
    fireEvent.click(screen.getByLabelText("编辑这条消息"));
    const input=screen.getByLabelText("编辑消息") as HTMLTextAreaElement;
    expect(input.value).toBe("原文");
    fireEvent.change(input,{target:{value:"改过的原文"}});
    fireEvent.click(screen.getByRole("button",{name:"保存并重新生成"}));
    await waitFor(()=>expect(editMessage).toHaveBeenCalledWith({sessionFile:file,targetId:"h1",text:"改过的原文"}));
    await waitFor(()=>expect(screen.queryByLabelText("编辑消息")).toBeNull());
  });

  test("取消不调用接口；接口报错时编辑框保留并显示错误", async () => {
    editMessage.mockRejectedValueOnce(new Error("会话正在回复，稍后再编辑"));
    render(<UserMessage item={item()} sessionFile={file}/>);
    fireEvent.click(screen.getByLabelText("编辑这条消息"));
    fireEvent.change(screen.getByLabelText("编辑消息"),{target:{value:"写了一半"}});
    fireEvent.click(screen.getByRole("button",{name:"取消"}));
    expect(screen.queryByLabelText("编辑消息")).toBeNull();
    fireEvent.click(screen.getByLabelText("编辑这条消息"));
    fireEvent.change(screen.getByLabelText("编辑消息"),{target:{value:"重试内容"}});
    fireEvent.click(screen.getByRole("button",{name:"保存并重新生成"}));
    expect((await screen.findByRole("alert")).textContent).toContain("会话正在回复，稍后再编辑");
    expect((screen.getByLabelText("编辑消息") as HTMLTextAreaElement).value).toBe("重试内容");
    expect(editMessage).toHaveBeenCalledTimes(1);
  });

  test("上传文件提示不进编辑框，附件链接仍保留", () => {
    render(<UserMessage item={item({text:"看这个\n\n📎 用户上传了文件 uploads/a.txt,请读取处理。"})} sessionFile={file}/>);
    fireEvent.click(screen.getByLabelText("编辑这条消息"));
    expect((screen.getByLabelText("编辑消息") as HTMLTextAreaElement).value).toBe("看这个");
    expect(screen.getByText("a.txt")).toBeTruthy();
  });

  test("回复进行中、未保存 historyId 或尚未处理的消息不可编辑", () => {
    useChatStore.setState(s=>({session:{...s.session!,streaming:true}}));
    const {rerender}=render(<UserMessage item={item()} sessionFile={file}/>);
    expect((screen.getByLabelText("编辑这条消息") as HTMLButtonElement).disabled).toBe(true);
    act(()=>useChatStore.setState(s=>({session:{...s.session!,streaming:false}})));
    rerender(<UserMessage item={item({historyId:undefined,id:"live:1"})} sessionFile={file}/>);
    expect(screen.queryByLabelText("编辑这条消息")).toBeNull();
    rerender(<UserMessage item={item()} sessionFile={file} pending/>);
    expect(screen.queryByLabelText("编辑这条消息")).toBeNull();
  });
});
