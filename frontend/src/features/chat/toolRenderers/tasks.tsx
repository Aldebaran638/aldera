// tasks.draft / tasks.update 专属渲染：先给一行动作摘要，再给状态计数与前几行变动；全量在「原始 JSON」里。
import {object, strings, text, type Tool} from "../../../domain/chatModel";
import {resultObject, type ToolRenderer} from "./types";

const MAX_LINES = 10;
const statusNames: Record<string, string> = {
  pending: "待处理",
  active: "处理中",
  done: "已完成",
  blocked: "阻塞",
};

function statusText(value: unknown): string {
  const raw = text(value);
  return statusNames[raw] ?? raw;
}

function countsText(counts: Record<string, unknown> | undefined): string {
  if (!counts) return "";
  const parts = Object.entries(counts)
    .filter(([, value]) => typeof value === "number")
    .map(([key, value]) => `${statusNames[key] ?? key} ${value}`);
  return parts.length ? `计数：${parts.join(" · ")}` : "";
}

function argsLine(tool: Tool): string {
  const args = object(tool.args);
  if (!args) return "";
  const ids = [...strings(args.ids), ...(typeof args.id === "string" ? [args.id] : [])];
  const status = statusText(args.status);
  const checkCount = Array.isArray(args.checks) ? args.checks.filter(check => object(check)?.passed === true).length : 0;
  const checks = Array.isArray(args.checks) && args.checks.length ? `，检查 ${checkCount}/${args.checks.length} 通过` : "";
  const items = Array.isArray(args.items) ? args.items.length : 0;
  const action = ids.length
    ? `${ids.join("、")}${status ? ` → ${status}` : ""}${checks}`
    : items
      ? `新增 ${items} 项`
      : args.read !== undefined
        ? "读取任务表"
        : args.list === "project"
          ? "调整任务表结构"
          : "";
  return action;
}

function resultLines(tool: Tool): string[] {
  const result = resultObject(tool);
  if (!result) return tool.output.trim() ? [tool.output] : [];
  const lines: string[] = [];
  const counts = countsText(object(result.counts));
  if (counts) lines.push(counts);
  const rows = Array.isArray(result.rows) ? result.rows : [];
  if (rows.length) {
    const page = object(result.page);
    const total = typeof page?.total === "number" ? page.total : rows.length;
    if (total > rows.length) lines.push(`共 ${total} 项，先看前 ${rows.length} 项`);
    for (const row of rows) {
      const item = object(row);
      const id = text(item?.id);
      const label = statusText(item?.status);
      const summary = text(item?.text) || text(item?.goal);
      if (id || summary) lines.push([label, id, summary].filter(Boolean).join(" "));
    }
  }
  if (typeof result.message === "string" && result.message) lines.push(result.message);
  if (typeof result.ok === "boolean" && !rows.length && !result.message) lines.push(result.ok ? "已保存" : "保存失败");
  if (Array.isArray(result.added) && result.added.length && !rows.length) {
    lines.push(`新增 ${result.added.length} 项：${result.added.map(row => text(object(row)?.id)).filter(Boolean).join("、")}`);
  }
  return lines.length ? lines : [tool.output].filter(Boolean);
}

export const tasksToolRenderer: ToolRenderer = {
  names: ["tasks.draft", "tasks.update"],
  label: () => "任务",
  icon: () => "tool.default",
  summary: tool => argsLine(tool) || text(object(resultObject(tool))?.message),
  rawToggle: true,
  renderBody: tool => {
    const lines = [argsLine(tool), ...resultLines(tool)].filter(Boolean);
    if (!lines.length) return <pre className="tool-out">{tool.output || (tool.status === "running" ? "" : "(无输出)")}</pre>;
    const shown = lines.slice(0, MAX_LINES);
    return <div className="tool-task">
      {shown.map((line, index) => <p key={index}>{line}</p>)}
      {lines.length > shown.length && <p className="tool-task-more">…还有 {lines.length - shown.length} 行，点右下「原始 JSON」看全量</p>}
    </div>;
  },
};
