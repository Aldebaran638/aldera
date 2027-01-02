// question.ask 专属渲染：把「问题 → 已选选项/补充回答」画成紧凑问答，不再把答案 JSON 原样倒出来。
import {object, text, type Tool} from "../../../domain/chatModel";
import {defaultSummary, resultObject, type ToolRenderer} from "./types";

type AskOption = {label: string};
type AskQuestion = {question: string; options?: AskOption[]};
type AskAnswer = {
  status?: string;
  option?: number;
  options?: number[];
  customAnswer?: string;
  answer?: string;
  text?: string;
  answers?: AskAnswer[];
};

function askQuestions(tool: Tool): AskQuestion[] {
  const args = object(tool.args);
  const batch = Array.isArray(args?.questions) ? args.questions : undefined;
  const source = batch ?? (args ? [args] : []);
  return source.flatMap(raw => {
    const item = object(raw);
    const question = text(item?.question);
    if (!question) return [];
    const options = Array.isArray(item?.options)
      ? item.options.flatMap(option => {
          const label = text(object(option)?.label);
          return label ? [{label}] : [];
        })
      : undefined;
    return [{question, ...(options?.length ? {options} : {})}];
  });
}

function answerText(question: AskQuestion, answer: AskAnswer | undefined, running: boolean): string {
  if (running) return "等待回答…";
  if (!answer) return "暂无答案";
  switch (answer.status) {
    case "deferred": return "已推迟，后续再答";
    case "cancelled": return "已取消";
    case "skipped": return "已跳过";
    case "pending": return "等待回答…";
    case "answered": {
      const picked = [...(answer.options ?? []), ...(answer.option !== undefined ? [answer.option] : [])]
        .map(index => question.options?.[index]?.label ?? `选项 ${index + 1}`);
      const extra = [answer.customAnswer, answer.answer, answer.text].filter(value => typeof value === "string" && value.trim());
      return [...picked, ...extra.map(value => value!.trim())].join("；") || "已回答（自由文本）";
    }
    default: return text(answer.answer) || text(answer.text) || "已结束";
  }
}

export const questionToolRenderer: ToolRenderer = {
  names: ["question.ask"],
  label: () => "提问",
  icon: () => "tool.default",
  summary: tool => askQuestions(tool)[0]?.question ?? defaultSummary(tool),
  rawToggle: true,
  renderBody: tool => {
    const questions = askQuestions(tool);
    const result = resultObject(tool) as AskAnswer | undefined;
    const answers = result?.answers ?? (result ? [result] : []);
    if (!questions.length) return <pre className="tool-out">{tool.output || (tool.status === "running" ? "" : "(无输出)")}</pre>;
    // 批量题的答案按序对应；只有答不出结构时才把原始文本露出来，不猜。
    const structured = answers.length > 0 || tool.status === "running";
    if (!structured && tool.output.trim()) return <pre className="tool-out">{tool.output}</pre>;
    return <div className="tool-qa">
      {questions.map((question, index) => (
        <div className="tool-q" key={index}>
          <p className="tool-q-text">{question.question}</p>
          <p className="tool-q-answer">{answerText(question, answers[index] ?? (questions.length === 1 ? answers[0] : undefined), tool.status === "running")}</p>
        </div>
      ))}
    </div>;
  },
};
