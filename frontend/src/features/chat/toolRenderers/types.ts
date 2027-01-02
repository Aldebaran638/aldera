// 工具展示适配契约：来源工具名落在哪个 renderer、摘要怎么读、展开体怎么画，都收在这里。
import type {ReactNode} from "react";
import {object, text, type Tool} from "../../../domain/chatModel";
import type {IconSlot} from "../../../ui/common/Icon";

// 图片阶段：ready 已有原图数据；meta 只有类型元信息（展开时自动拉取）；loading 拉取中；error 拉取失败可重试。
export type ToolImagePhase = "ready" | "loading" | "meta" | "error";

export type ToolRenderContext = {
  imagePhase: ToolImagePhase;
  onRetryImages: () => void;
};

export type ToolRenderer = {
  names: readonly string[];
  label: (name: string) => string;
  icon: (name: string) => IconSlot;
  summary: (tool: Tool) => string;
  renderBody: (tool: Tool, ctx: ToolRenderContext) => ReactNode;
  // 有 rawToggle 的卡片在展开体右下角给一个「原始 JSON」开关，排障时一键看真实输出。
  rawToggle?: boolean;
};

// 通用摘要：命令最显眼，其次说明、路径、模式、动作；都没有就空着，靠标签认工具。
export function defaultSummary(tool: Tool): string {
  const args = object(tool.args);
  const command = text(args?.command);
  if (command) return command.replace(/\s+/g, " ");
  return text(args?.description) || text(args?.path) || text(args?.pattern) || text(args?.action);
}

// 结构化结果优先读 details（实时事件原样带回），没有再试着把文本输出当 JSON 解析；都失败返回 undefined 走纯文本。
export function resultObject(tool: Tool): Record<string, unknown> | undefined {
  const details = object(tool.details);
  if (details && Object.keys(details).length) return details;
  try {
    const parsed: unknown = JSON.parse(tool.output);
    return object(parsed);
  } catch {
    return undefined;
  }
}

export function outputText(tool: Tool): string {
  return tool.output || (tool.status === "running" ? "" : "(无输出)");
}
