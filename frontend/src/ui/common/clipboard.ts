// 写文本到系统剪贴板：嵌套 iframe（如 VS Code 侧栏）会挡住 Clipboard API，退回到选中文本复制。
export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 权限策略拒绝或文档未聚焦时，用下面的选区复制兜底。
  }
  const previous = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
  const area = document.createElement("textarea");
  area.value = text;
  area.readOnly = true;
  area.style.position = "fixed";
  area.style.opacity = "0";
  area.style.pointerEvents = "none";
  document.body.appendChild(area);
  area.select();
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch {
    copied = false;
  }
  area.remove();
  previous?.focus();
  return copied;
}
