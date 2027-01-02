// 工具渲染注册表：ToolCard 按工具名查表，查不到走通用兜底；新增工具只需在这里加一项。
import {bashToolRenderer} from "./bash";
import {defaultToolRenderer} from "./default";
import {fileToolRenderer} from "./fileDiff";
import {questionToolRenderer} from "./question";
import {tasksToolRenderer} from "./tasks";
import type {ToolRenderer} from "./types";

export type {ToolImagePhase, ToolRenderContext, ToolRenderer} from "./types";
export {defaultSummary, outputText, resultObject} from "./types";

const toolRenderers: readonly ToolRenderer[] = [
  bashToolRenderer,
  fileToolRenderer,
  questionToolRenderer,
  tasksToolRenderer,
  defaultToolRenderer,
];

export function rendererFor(name: string): ToolRenderer {
  return toolRenderers.find(renderer => renderer.names.includes(name)) ?? defaultToolRenderer;
}
