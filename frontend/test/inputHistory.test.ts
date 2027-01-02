// 输入历史存储：按会话隔离、保留指令模式、连续重复去重、淘汰最旧与坏数据，并只记发送成功的回填。
import {afterEach, describe, expect, test} from "vitest";
import {readInputHistory,rememberInput} from "../src/store/inputHistory";
import {receipt,useDelivery} from "../src/store/delivery";
import {useComposerStore} from "../src/store/stores";

afterEach(()=>{
  localStorage.clear();
  useComposerStore.setState({drafts:{}});
});

describe("输入历史存储", () => {
  test("按会话隔离保存文本与指令模式，连续重复只留一条", () => {
    rememberInput("/a.jsonl","第一条",0);
    rememberInput("/a.jsonl","第二条",1);
    rememberInput("/a.jsonl","第二条",1);
    rememberInput("/b.jsonl","别的会话",0);
    expect(readInputHistory("/a.jsonl")).toEqual([{text:"第一条",bang:0},{text:"第二条",bang:1}]);
    expect(readInputHistory("/b.jsonl")).toEqual([{text:"别的会话",bang:0}]);
  });

  test("空白不记，坏数据与旧格式条目被跳过", () => {
    rememberInput("/a.jsonl","   ",0);
    expect(readInputHistory("/a.jsonl")).toEqual([]);
    localStorage.setItem("aldera-input-history:/a.jsonl",JSON.stringify([{text:"可用",bang:0},{text:1,bang:0},{text:"坏模式",bang:9},null]));
    expect(readInputHistory("/a.jsonl")).toEqual([{text:"可用",bang:0}]);
    localStorage.setItem("aldera-input-history:/a.jsonl","{not json");
    expect(readInputHistory("/a.jsonl")).toEqual([]);
  });

  test("超过 200 条淘汰最旧的", () => {
    for(let i=0;i<205;i++)rememberInput("/a.jsonl",`消息 ${i}`,0);
    const list=readInputHistory("/a.jsonl");
    expect(list).toHaveLength(200);
    expect(list[0]?.text).toBe("消息 5");
    expect(list.at(-1)?.text).toBe("消息 204");
  });

  test("只有保存成功的回执写入历史；拒绝不记，灵感讨论不记", () => {
    const file="/tmp/receipt.jsonl",messageId="a".repeat(32);
    const input={text:"要记下的消息",files:[],bang:1 as const,messageId};
    useDelivery.setState({[file]:{input,state:"sending"}});
    receipt({type:"prompt-receipt",sessionFile:file,messageId,status:"rejected"});
    expect(readInputHistory(file)).toEqual([]);
    useDelivery.setState({[file]:{input,state:"sending"}});
    receipt({type:"prompt-receipt",sessionFile:file,messageId,status:"saved"});
    expect(readInputHistory(file)).toEqual([{text:"要记下的消息",bang:1}]);
    const discussion={text:"仅讨论以下灵感",files:[],bang:0 as const,messageId:"b".repeat(32),origin:"discussion" as const};
    useDelivery.setState({[file]:{input:discussion,state:"sending"}});
    receipt({type:"prompt-receipt",sessionFile:file,messageId:discussion.messageId,status:"saved"});
    expect(readInputHistory(file)).toEqual([{text:"要记下的消息",bang:1}]);
  });
});
