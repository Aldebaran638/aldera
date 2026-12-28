import {act,cleanup,fireEvent,render,screen} from "@testing-library/react";
import {afterEach,expect,test,vi} from "vitest";
import {PendingDialog} from "../src/components/pending/PendingDialog";
import type {Dialog} from "../src/domain/protocol";
import {useOverlayStore} from "../src/store/stores";

vi.mock("../src/store/runtime",()=>({send:vi.fn(()=>true)}));

const batch=(sessionFile?:string):Extract<Dialog,{type:"ui-batch"}>=>({
  type:"ui-batch",id:"dlg-9",sessionFile,canDefer:true,
  questions:[{questionId:"q1",question:"先做哪项?",multiSelect:false,options:[{label:"A"}]}],
});
afterEach(()=>{cleanup();sessionStorage.clear();useOverlayStore.setState({dialog:undefined});vi.clearAllMocks();});

test("批量问题内嵌在当前会话输入区上方，不覆盖整页",()=>{
  useOverlayStore.setState({dialog:batch("/job/one.jsonl")});
  const {container}=render(<PendingDialog sessionFile="/job/one.jsonl"/>);
  expect(container.querySelector(".overlay")).toBeNull();
  const sheet=container.querySelector(".pending-dialog.batch-sheet")!;
  expect(sheet.getAttribute("role")).toBe("dialog");
  expect(sheet.textContent).toContain("先做哪项?");
});

test("其他会话的待处理弹窗不渲染，切回原会话后草稿仍在",()=>{
  useOverlayStore.setState({dialog:batch("/job/one.jsonl")});
  const {container,rerender}=render(<PendingDialog sessionFile="/job/one.jsonl"/>);
  fireEvent.click(screen.getByRole("button",{name:"A"}));
  fireEvent.change(screen.getByLabelText("补充回答"),{target:{value:"原会话草稿"}});
  rerender(<PendingDialog sessionFile="/job/two.jsonl"/>);
  expect(container.querySelector(".pending-dialog")).toBeNull();
  rerender(<PendingDialog sessionFile="/job/one.jsonl"/>);
  expect(screen.getByLabelText<HTMLTextAreaElement>("补充回答").value).toBe("原会话草稿");
  expect(screen.getByRole("button",{name:"A"}).getAttribute("aria-pressed")).toBe("true");
  act(()=>{useOverlayStore.setState({dialog:batch("/job/two.jsonl")});});
  expect(container.querySelector(".pending-dialog")).toBeNull();
});

test("未携带会话归属的旧版弹窗仍按当前会话展示",()=>{
  useOverlayStore.setState({dialog:batch(undefined)});
  const {container}=render(<PendingDialog sessionFile="/job/one.jsonl"/>);
  expect(container.querySelector(".pending-dialog.batch-sheet")).not.toBeNull();
});
