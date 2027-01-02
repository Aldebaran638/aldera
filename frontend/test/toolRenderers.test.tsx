// 工具展示适配层：读图缩略图可点大图、元信息图片展开才拉原图、question/tasks 走结构化卡、bash/diff 不回退。
import {cleanup,fireEvent,render,waitFor} from "@testing-library/react";
import {afterEach,beforeEach,expect,test,vi} from "vitest";
import {emptyChat,type Tool} from "../src/domain/chatModel";
import {useChatStore,useOverlayStore} from "../src/store/stores";

const {historyItem}=vi.hoisted(()=>({historyItem:vi.fn()}));
vi.mock("../src/store/runtime",()=>({
  api:{historyItem,fileUrl:()=>""},
  send:vi.fn(()=>true),
  promptAcknowledged:vi.fn(),
  promptRejected:vi.fn(),
}));
const {ToolCard}=await import("../src/features/chat/ToolCard");
const timestamp=Date.parse("2026-01-01T00:00:00Z"),iso=new Date(timestamp).toISOString();
const session={open:true,sessionTitle:"chat",sessionFile:"/s.jsonl",streaming:false,compacting:false,model:null,permissionMode:"ask" as const,contextUsage:null,drift:false};

const tool=(patch:Partial<Tool>):Tool=>({
  id:"tool:x",kind:"tool",toolCallId:"x",name:"read",args:{path:"/tmp/ya1.png"},
  output:"Read image file [image/png]",status:"ok",animate:false,...patch,
});
function openCard(container:HTMLElement){
  const card=container.querySelector("details.tool-exec") as HTMLDetailsElement;
  fireEvent.click(card.querySelector("summary")!);
  return card;
}

beforeEach(()=>{historyItem.mockReset();useChatStore.setState({session,chat:emptyChat()});useOverlayStore.setState({image:undefined});});
afterEach(cleanup);

test("读图工具直接展示图片缩略图，点击打开基础 Lightbox 大图",()=>{
  const view=render(<ToolCard tool={tool({images:[{mimeType:"image/png",data:"aGVsbG8="}]})} sessionFile="/s.jsonl"/>);
  openCard(view.container);
  const img=view.container.querySelector<HTMLImageElement>(".tool-img img");
  expect(img?.getAttribute("src")).toContain("data:image/png;base64,aGVsbG8=");
  expect(view.container.querySelector(".tool-out")?.textContent).toContain("Read image file");
  fireEvent.click(view.container.querySelector<HTMLButtonElement>(".tool-img")!);
  expect(useOverlayStore.getState().image?.src).toContain("data:image/png;base64,aGVsbG8=");
  expect(useOverlayStore.getState().image?.gallery).toHaveLength(1);
});

test("只有元信息的图片先占位，展开才按 historyId 拉单条原图并原地换成缩略图",async()=>{
  const pending=tool({historyId:"h9",images:[{mimeType:"image/png"}]});
  useChatStore.setState({chat:{...emptyChat(),items:[pending]}});
  const view=render(<ToolCard tool={pending} sessionFile="/s.jsonl"/>);
  expect(view.container.querySelector(".tool-img.is-waiting")).toBeTruthy();
  expect(view.container.querySelector(".tool-img img")).toBeNull();
  expect(historyItem).not.toHaveBeenCalled();
  historyItem.mockResolvedValueOnce({item:{historyId:"h9",timestamp:iso,kind:"toolResult",toolCallId:"x",toolName:"read",isError:false,text:"Read image file [image/png]",images:[{mimeType:"image/png",data:"aGVsbG8="}]}});
  openCard(view.container);
  await waitFor(()=>expect(historyItem).toHaveBeenCalledWith("/s.jsonl","h9"));
  await waitFor(()=>expect(useChatStore.getState().chat.items.some(item=>item.kind==="tool"&&(item.images?.[0]?.data)==="aGVsbG8=")).toBe(true));
  const stored=useChatStore.getState().chat.items.find(item=>item.kind==="tool") as Tool;
  view.rerender(<ToolCard tool={stored} sessionFile="/s.jsonl"/>);
  expect(view.container.querySelector<HTMLImageElement>(".tool-img img")?.getAttribute("src")).toContain("aGVsbG8=");
});

test("question.ask 渲染问题与已选选项，不默认倒原始 JSON；可一键切原始",()=>{
  const answer={status:"answered",option:1};
  const view=render(<ToolCard tool={tool({
    name:"question.ask",
    args:{question:"用哪个数据库？影响本地存储选型。",options:[{label:"Postgres"},{label:"SQLite"}]},
    output:JSON.stringify(answer),details:answer,
  })} sessionFile="/s.jsonl"/>);
  expect(view.container.querySelector(".tool-label")?.textContent).toBe("提问");
  openCard(view.container);
  expect(view.container.querySelector(".tool-q-text")?.textContent).toContain("用哪个数据库");
  expect(view.container.querySelector(".tool-q-answer")?.textContent).toContain("SQLite");
  expect(view.container.textContent).not.toContain("\"option\"");
  fireEvent.click([...view.container.querySelectorAll("button")].find(button=>button.textContent?.includes("原始 JSON"))!);
  expect(view.container.querySelector(".tool-out")?.textContent).toContain("\"option\": 1");
});

test("tasks.update 渲染动作与计数摘要，不把整表 JSON 倒进展开体",()=>{
  const view=render(<ToolCard tool={tool({
    name:"tasks.update",
    args:{ids:["U101"],status:"done",checks:[{passed:true,result:"ok",proof:"/x"},{passed:true,result:"ok2",proof:"/y"}]},
    output:JSON.stringify({ok:true,counts:{done:3,pending:2}}),
  })} sessionFile="/s.jsonl"/>);
  openCard(view.container);
  const body=view.container.querySelector(".tool-task")?.textContent ?? "";
  expect(body).toContain("U101 → 已完成");
  expect(body).toContain("检查 2/2 通过");
  expect(body).toContain("已完成 3");
  expect(body).toContain("待处理 2");
  expect(body).not.toContain("\"ok\"");
});

test("bash 与 edit 仍走各自展开体：命令区与 diff 高亮不回退",()=>{
  const bash=render(<ToolCard tool={tool({name:"bash",args:{command:"ls /tmp"},output:"a.txt\nb.txt"})} sessionFile="/s.jsonl"/>);
  openCard(bash.container);
  expect(bash.container.querySelector(".tool-cmd")?.textContent).toBe("ls /tmp");
  expect(bash.container.querySelector(".tool-out")?.textContent).toContain("a.txt");
  bash.unmount();
  const edit=render(<ToolCard tool={tool({name:"edit",args:{path:"/tmp/a.ts"},output:"",details:{diff:"@@ -1 +1 @@\n-old\n+new\n"}})} sessionFile="/s.jsonl"/>);
  expect(edit.container.querySelector(".tool-args")?.textContent).toContain("/tmp/a.ts");
  openCard(edit.container);
  expect(edit.container.querySelector(".diff")?.textContent).toContain("+new");
  expect(edit.container.querySelector('[data-diff="add"]')?.textContent).toContain("+new");
});
