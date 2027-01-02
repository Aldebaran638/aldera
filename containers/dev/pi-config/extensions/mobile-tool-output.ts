// Spill oversized container tool output to /tmp/aldera-tool-out before it enters model context.
import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import type { ExtensionAPI, ToolResultEvent, ToolResultEventResult } from "@earendil-works/pi-coding-agent";

const LINE_LIMIT = 120;
const BYTE_LIMIT = 8192;
const PREVIEW_RESERVE = 800;
const MAX_LINE_BYTES = 2048;
const ROOT = join(tmpdir(), "aldera-tool-out");
let lastPrune = 0;

function safe(value: string, fallback: string): string {
	const cleaned = value.replace(/[^A-Za-z0-9._-]/g, "_").replace(/^\.+/, "_").slice(0, 160);
	return cleaned || fallback;
}

function truncateLine(line: string, maxBytes: number, keepTail = false): string {
	if (Buffer.byteLength(line, "utf8") <= maxBytes) return line;
	const suffix = "…";
	const budget = Math.max(0, maxBytes - Buffer.byteLength(suffix, "utf8"));
	if (!keepTail) {
		let used = 0;
		let out = "";
		for (const char of line) {
			const size = Buffer.byteLength(char, "utf8");
			if (used + size > budget) break;
			out += char;
			used += size;
		}
		return out + suffix;
	}
	let used = 0;
	let end = line.length;
	const chars: string[] = [];
	while (end > 0) {
		let start = end - 1;
		const low = line.charCodeAt(start);
		if (low >= 0xDC00 && low <= 0xDFFF && start > 0) {
			const high = line.charCodeAt(start - 1);
			if (high >= 0xD800 && high <= 0xDBFF) start--;
		}
		const char = line.slice(start, end);
		const size = Buffer.byteLength(char, "utf8");
		if (used + size > budget) break;
		chars.push(char);
		used += size;
		end = start;
	}
	return suffix + chars.reverse().join("");
}

function pruneOld(root: string): void {
	const now = Date.now();
	if (now - lastPrune < 60 * 60 * 1000) return;
	lastPrune = now;
	let entries;
	try { entries = readdirSync(root, { withFileTypes: true }); } catch { return; }
	for (const entry of entries) {
		if (!entry.isDirectory()) continue;
		const dir = join(root, entry.name);
		try { if (statSync(dir).mtimeMs < now - 7 * 24 * 60 * 60 * 1000) rmSync(dir, { recursive: true, force: true }); } catch { /* Removed concurrently. */ }
	}
}

function isFailedResult(event: ToolResultEvent): boolean {
	if (event.isError) return true;
	const structured = event.structuredContent;
	if (!structured || typeof structured !== "object" || Array.isArray(structured)) return false;
	const code = (structured as Record<string, unknown>).exitCode ?? (structured as Record<string, unknown>).exit_code;
	return typeof code === "number" && code !== 0;
}

export default function (pi: ExtensionAPI) {
	pi.on("tool_result", (event, ctx): ToolResultEventResult | undefined => {
		type Block = ToolResultEvent["content"][number];
		const textOf = (block: Block): string | undefined => {
			const candidate = block as { type?: unknown; text?: unknown };
			return candidate.type === "text" && typeof candidate.text === "string" ? candidate.text : undefined;
		};
		const texts = event.content.map(textOf).filter((text): text is string => text !== undefined);
		if (!texts.length) return;
		const text = texts.join("\n");
		const totalBytes = Buffer.byteLength(text, "utf8");
		const lines = text.split(/\r?\n/);
		const totalLines = lines.length;
		if (totalLines <= LINE_LIMIT && totalBytes <= BYTE_LIMIT) return;

		const failed = isFailedResult(event);
		const headCount = Math.min(failed ? 20 : 50, totalLines);
		const tailCount = Math.min(failed ? 80 : 30, Math.max(0, totalLines - headCount));
		const head = lines.slice(0, headCount);
		const tail = tailCount ? lines.slice(lines.length - tailCount) : [];
		const omittedLines = Math.max(0, totalLines - headCount - tailCount);
		const savedTo = join(ROOT, safe(ctx.sessionManager.getSessionId(), "session"), `${safe(event.toolCallId, "tool")}.log`);
		mkdirSync(dirname(savedTo), { recursive: true, mode: 0o700 });
		writeFileSync(savedTo, text, { encoding: "utf8", mode: 0o600 });
		pruneOld(ROOT);

		const selected = Math.max(1, head.length + tail.length);
		const budget = Math.max(512, BYTE_LIMIT - PREVIEW_RESERVE - selected);
		// Give short lines only the bytes they need; share the remainder among longer lines.
		const lengths = [...head, ...tail].map(line => Buffer.byteLength(line)).sort((a, b) => a - b);
		let remaining = budget;
		let perLine = MAX_LINE_BYTES;
		for (let i = 0; i < lengths.length; i++) {
			const share = Math.floor(remaining / (lengths.length - i));
			if (lengths[i] > share) { perLine = Math.min(perLine, share); break; }
			remaining -= lengths[i];
		}
		const singleErrorLine = failed && totalLines === 1;
		const headPreview = head.map(line => truncateLine(line, perLine, singleErrorLine));
		const tailPreview = tail.map(line => truncateLine(line, perLine, failed));
		const marker = `[输出已截断 totalLines=${totalLines} totalBytes=${totalBytes} omittedLines=${omittedLines} preview≤${LINE_LIMIT}行/${BYTE_LIMIT}B 单行≤${perLine}B，完整输出分段读取 savedTo: ${savedTo}]`;
		const preview = omittedLines > 0
			? [...headPreview, marker, ...tailPreview].join("\n")
			: [...headPreview, ...tailPreview, marker].join("\n");
		const images = event.content.filter(block => textOf(block) === undefined);
		return { content: [{ type: "text", text: preview }, ...images] };
	});
}
