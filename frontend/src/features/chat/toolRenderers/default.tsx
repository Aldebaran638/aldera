// 通用兜底渲染器：所有没注册专属适配的工具走这里，文本输出 + 图片缩略图（读图等自动受益）。
import {diffLines} from "../../../domain/diff";
import {object, text, type Tool} from "../../../domain/chatModel";
import type {IconSlot} from "../../../ui/common/Icon";
import {ToolImages} from "./images";
import {defaultSummary, outputText, type ToolRenderer} from "./types";

const labels: Record<string, string> = {read: "读取", grep: "搜索", find: "查找", ls: "列目录"};
const knownIcons = new Set(["read", "edit", "write", "grep", "find", "ls", "bash"]);

export const defaultToolRenderer: ToolRenderer = {
  names: [],
  label: name => labels[name] ?? name,
  icon: name => `tool.${knownIcons.has(name) ? name : "default"}` as IconSlot,
  summary: defaultSummary,
  renderBody: (tool: Tool, ctx) => {
    const diff = text(object(tool.details)?.diff);
    return <>
      {diff
        ? <pre className="diff">{diffLines(diff).map((line, index) => <span key={index} data-diff={line.kind}>{line.text}{"\n"}</span>)}</pre>
        : <pre className="tool-out">{outputText(tool)}</pre>}
      <ToolImages tool={tool} ctx={ctx}/>
    </>;
  },
};
