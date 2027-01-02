// edit/write 专属渲染：有 diff 就看逐行差异，没有才看工具的文本回执；摘要始终是文件路径。
import {diffLines} from "../../../domain/diff";
import {object, text, type Tool} from "../../../domain/chatModel";
import type {IconSlot} from "../../../ui/common/Icon";
import {ToolImages} from "./images";
import {defaultSummary, outputText, type ToolRenderer} from "./types";

export const fileToolRenderer: ToolRenderer = {
  names: ["edit", "write"],
  label: name => name === "edit" ? "编辑" : "写入",
  icon: name => `tool.${name}` as IconSlot,
  summary: defaultSummary,
  rawToggle: true,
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
