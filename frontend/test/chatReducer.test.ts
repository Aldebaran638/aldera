import {expect,test} from "vitest";
import {chatReducer} from "../src/domain/chatReducer";
import {emptyChat} from "../src/domain/chatModel";
import type {HistoryItem,Hello} from "../src/domain/protocol";
const timestamp=Date.parse("2026-01-01T00:00:00Z");
const iso=new Date(timestamp).toISOString();
const user={role:"user",content:"Hi",timestamp};
const assistant={role:"assistant",content:[{type:"thinking",thinking:"A"},{type:"text",text:"Hello"},{type:"toolCall",id:"x",name:"read",arguments:{path:"file"}}],stopReason:"toolUse",timestamp};
const result={role:"toolResult",toolCallId:"x",toolName:"read",content:[{type:"text",text:"contents"}],isError:false,timestamp};
const metadata=(historyId:string)=>({historyId,timestamp:iso});
const history:HistoryItem[]=[
  {...metadata("1"),kind:"user",text:"Hi"},
  {...metadata("2"),kind:"assistant",parts:[{type:"thinking",text:"A"},{type:"text",text:"Hello"},{type:"toolCall",toolCallId:"x",toolName:"read",args:{path:"file"}}],stopReason:"toolUse"},
  {...metadata("3"),kind:"toolResult",toolName:"read",toolCallId:"x",text:"contents",isError:false},
];
const hello=(history:HistoryItem[]):Hello=>({type:"hello",dev:false,history,models:[],historyVersion:{count:history.length,tailId:null},state:{open:true,sessionTitle:"chat",streaming:false,compacting:false,model:null,permissionMode:"ask",contextUsage:null,drift:false}});
test("replay and streaming settle to the same renderable parts and tool outcome",()=>{
  const events=[{type:"agent_start"},{type:"message_start",message:user},{type:"message_start",message:{...assistant,content:[]}},{type:"message_update",assistantMessageEvent:{type:"thinking_delta",contentIndex:0,delta:"A"}},{type:"message_update",assistantMessageEvent:{type:"text_delta",contentIndex:1,delta:"Hel"}},{type:"message_end",message:assistant},{type:"tool_execution_start",toolName:"read",toolCallId:"x",args:{path:"file"}},{type:"tool_execution_end",toolName:"read",toolCallId:"x",result:{content:result.content},isError:false},{type:"message_end",message:result},{type:"agent_settled"}];
  const live=events.reduce((state,event)=>chatReducer(state,{type:"event",event}),emptyChat());
  const replay=chatReducer(emptyChat(),{type:"snapshot",hello:hello(history)});
  const view=(chat:typeof live)=>chat.items.map(item=>{
    switch(item.kind){
      case "user":return [item.kind,item.text,item.images];
      case "assistant":return [item.kind,item.isStreaming,item.parts,item.stopReason];
      case "tool":return [item.kind,item.name,item.toolCallId,item.status,item.output];
      default:return [item.kind];
    }
  });
  expect(view(live)).toEqual(view(replay));
});
test("prepending deduplicates pages and large tool skeleton keeps pairing then hydrates in place",()=>{
  const [first,second,third]=history;
  if(!first||!second||!third)throw new Error("fixture");
  const skeleton={...metadata(third.historyId),kind:"toolResult" as const,toolCallId:"x",toolName:"read",isError:false,bodyDeferred:true,deferredBytes:30000};
  const state=chatReducer(emptyChat(),{type:"snapshot",hello:hello([second,skeleton])});
  const large=state.items.find(item=>item.kind==="tool");
  expect(large).toMatchObject({kind:"tool",toolCallId:"x",historyId:third.historyId,bodyDeferred:true,output:""});
  const older=chatReducer(state,{type:"older",history:[first,second]});
  expect(older.items.map(x=>x.kind)).toEqual(["user","assistant","tool"]);
  // 大工具结果保留 toolCallId 配对，水合后还是同一个节点 id，不会换皮肤或丢配对。
  const hydrated=chatReducer(older,{type:"hydrate",item:third});
  expect(hydrated.items.map(x=>x.kind)).toEqual(["user","assistant","tool"]);
  expect(hydrated.items.find(x=>x.kind==="tool")).toMatchObject({id:"tool:x",toolCallId:"x",output:"contents"});
});
test("tool result images survive realtime events, message_end and history replay",()=>{
  const image={type:"image",data:"QUFB",mimeType:"image/png"};
  const imageResult={...result,content:[{type:"text",text:"Read image file [image/png]"},image]};
  const live=[{type:"tool_execution_start",toolName:"read",toolCallId:"x",args:{path:"/tmp/a.png"}},{type:"tool_execution_end",toolName:"read",toolCallId:"x",result:{content:imageResult.content},isError:false},{type:"message_end",message:imageResult}]
    .reduce((state,event)=>chatReducer(state,{type:"event",event}),emptyChat());
  const liveTool=live.items.find(item=>item.kind==="tool");
  expect(liveTool?.kind==="tool"?liveTool.images:undefined).toEqual([{mimeType:"image/png",data:"QUFB"}]);
  const replay=chatReducer(emptyChat(),{type:"snapshot",hello:hello([{...metadata("3"),kind:"toolResult",toolCallId:"x",toolName:"read",text:"Read image file [image/png]",isError:false,images:[{mimeType:"image/png",data:"QUFB"}]}])});
  const replayTool=replay.items.find(item=>item.kind==="tool");
  expect(replayTool?.kind==="tool"?replayTool.images:undefined).toEqual([{mimeType:"image/png",data:"QUFB"}]);
});
test("large compaction skeleton uses the same summary kind without summary text until hydrate",()=>{
  const item={...metadata("9"),kind:"compaction" as const,bodyDeferred:true,deferredBytes:83000,tokensBefore:12000};
  const state=chatReducer(emptyChat(),{type:"snapshot",hello:hello([item])});
  expect(state.items[0]).toMatchObject({kind:"compaction",summary:"",bodyDeferred:true,deferredBytes:83000});
  const full={...metadata("9"),kind:"compaction" as const,summary:"长摘要",tokensBefore:12000};
  expect(chatReducer(state,{type:"hydrate",item:full}).items[0]).toMatchObject({kind:"compaction",summary:"长摘要",tokensBefore:12000});
});

test("live user message picks up historyId on message_end without duplicating", ()=>{
  const started=chatReducer(emptyChat(),{type:"event",event:{type:"message_start",message:user}});
  expect(started.items).toHaveLength(1);
  const ended=chatReducer(started,{type:"event",event:{type:"message_end",message:user,historyId:"entry-u"}});
  expect(ended.items).toHaveLength(1);
  expect(ended.items[0]).toMatchObject({kind:"user",historyId:"entry-u"});
});
test("branch reset replaces the transcript and drops the old suffix", ()=>{
  const full=chatReducer(emptyChat(),{type:"snapshot",hello:hello(history)});
  const reset=chatReducer(full,{type:"branch",history:[history[0]!]});
  expect(reset.items.map(item=>item.kind)).toEqual(["user"]);
  expect(reset.items[0]).toMatchObject({kind:"user",historyId:"1"});
});

test("live model and thinking level entries appear immediately and match persisted history",()=>{
  let chat=chatReducer(emptyChat(),{type:"event",event:{type:"entry_appended",entry:{id:"m1",type:"model_change",provider:"mock",modelId:"alt"}}});
  chat=chatReducer(chat,{type:"event",event:{type:"entry_appended",entry:{id:"t1",type:"thinking_level_change",thinkingLevel:"high"}}});
  expect(chat.items.map(item=>item.kind==="system"?item.text:item.kind)).toEqual(["Model → mock/alt","Thinking level → high"]);
  expect(chat.items.every(item=>item.enter==="live")).toBe(true);
  const snapshot=chatReducer(chat,{type:"snapshot",hello:hello([
    {...metadata("m1"),kind:"system" as const,tone:"info",text:"Model → mock/alt"},
    {...metadata("t1"),kind:"system" as const,tone:"info",text:"Thinking level → high"},
  ])});
  expect(snapshot.items.map(item=>({id:item.id,text:item.kind==="system"?item.text:""}))).toEqual([
    {id:"history:m1",text:"Model → mock/alt"},
    {id:"history:t1",text:"Thinking level → high"},
  ]);
});
