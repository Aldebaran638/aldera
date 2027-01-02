// 剪贴板复制：Clipboard API 被 iframe 权限策略挡住时退回选区复制，失败返回 false。
import {afterEach, describe, expect, test, vi} from "vitest";
import {copyToClipboard} from "../src/ui/common/clipboard";

const original = navigator.clipboard;
afterEach(() => {
  Object.defineProperty(navigator, "clipboard", {configurable: true, value: original});
  Reflect.deleteProperty(document, "execCommand");
});

describe("copyToClipboard", () => {
  test("优先使用 Clipboard API", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {configurable: true, value: {writeText}});
    const exec = vi.fn(() => false);
    Object.defineProperty(document, "execCommand", {configurable: true, value: exec});
    await expect(copyToClipboard("正文")).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith("正文");
    expect(exec).not.toHaveBeenCalled();
  });

  test("Clipboard API 被权限策略拒绝时用选区复制兜底", async () => {
    // VS Code 侧栏的嵌套 iframe 没有 clipboard-write 委托，writeText 抛 NotAllowedError。
    const writeText = vi.fn().mockRejectedValue(new DOMException("blocked", "NotAllowedError"));
    Object.defineProperty(navigator, "clipboard", {configurable: true, value: {writeText}});
    let copied = "";
    const exec = vi.fn(() => {
      copied = document.querySelector("textarea")?.value ?? "";
      return true;
    });
    Object.defineProperty(document, "execCommand", {configurable: true, value: exec});
    const button = document.createElement("button");
    document.body.appendChild(button);
    button.focus();
    await expect(copyToClipboard("恢复的正文")).resolves.toBe(true);
    expect(exec).toHaveBeenCalledWith("copy");
    expect(copied).toBe("恢复的正文");
    expect(document.querySelectorAll("textarea")).toHaveLength(0);
    expect(document.activeElement).toBe(button);
    button.remove();
  });

  test("两条路径都不可用时返回 false", async () => {
    Object.defineProperty(navigator, "clipboard", {configurable: true, value: undefined});
    Object.defineProperty(document, "execCommand", {configurable: true, value: vi.fn(() => false)});
    await expect(copyToClipboard("正文")).resolves.toBe(false);
  });
});
