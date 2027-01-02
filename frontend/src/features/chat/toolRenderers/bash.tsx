// bash 专属渲染：命令在最上面单独成行，输出跟在下面；命令缺省时退回纯输出。
import {object, text, type Tool} from "../../../domain/chatModel";
import {ToolImages} from "./images";
import {defaultSummary, outputText, type ToolRenderer} from "./types";

export const bashToolRenderer: ToolRenderer = {
  names: ["bash"],
  label: () => "Bash",
  icon: () => "tool.bash",
  summary: defaultSummary,
  rawToggle: true,
  renderBody: (tool: Tool, ctx) => {
    const command = text(object(tool.args)?.command);
    return <>
      {command && <pre className="tool-cmd">{command}</pre>}
      <pre className="tool-out">{outputText(tool)}</pre>
      <ToolImages tool={tool} ctx={ctx}/>
    </>;
  },
};
