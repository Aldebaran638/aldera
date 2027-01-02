// Generic spill-to-disk guard for oversized tool results before they enter model context.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ExtensionAPI, ToolResultEvent, ToolResultEventResult } from "./pi.mts";

export const TOOL_OUTPUT_LINE_LIMIT = 120;
export const TOOL_OUTPUT_BYTE_LIMIT = 8192;
export const DEFAULT_TOOL_OUTPUT_ROOT = path.join(os.tmpdir(), "aldera-tool-out");

const HEAD_LINES_OK = 50;
const TAIL_LINES_OK = 30;
const HEAD_LINES_ERROR = 20;
const TAIL_LINES_ERROR = 80;
const PREVIEW_BUDGET_RESERVE = 800;
const MAX_LINE_BYTES = 2048;
const PRUNE_INTERVAL_MS = 60 * 60 * 1000;
const OUTPUT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
let lastPrune = 0;

export interface ToolOutputOptions {
	rootDir?: string;
	sessionId?: string;
	toolCallId?: string;
	failed?: boolean;
}

export interface ToolOutputResult {
	preview: string;
	savedTo: string;
	totalLines: number;
	totalBytes: number;
	omittedLines: number;
}

function safeSegment(value: string, fallback: string): string {
	const cleaned = value.replace(/[^A-Za-z0-9._-]/g, "_").replace(/^\.+/, "_").slice(0, 160);
	return cleaned || fallback;
}

/** Path where the complete output of one tool call is kept for later slicing. */
export function toolOutputPath(rootDir: string, sessionId: string, toolCallId: string): string {
	return path.join(rootDir, safeSegment(sessionId, "session"), `${safeSegment(toolCallId, "tool")}.log`);
}

function truncateUtf8(line: string, maxBytes: number, keepTail = false): string {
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
	// Preserve code point boundaries when clipping the last bytes of an error line.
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

function pruneOldOutputs(rootDir: string): void {
	const now = Date.now();
	if (now - lastPrune < PRUNE_INTERVAL_MS) return;
	lastPrune = now;
	let entries: fs.Dirent[];
	try {
		entries = fs.readdirSync(rootDir, { withFileTypes: true });
	} catch {
		return;
	}
	const cutoff = now - OUTPUT_MAX_AGE_MS;
	for (const entry of entries) {
		if (!entry.isDirectory()) continue;
		const dir = path.join(rootDir, entry.name);
		try {
			if (fs.statSync(dir).mtimeMs < cutoff) fs.rmSync(dir, { recursive: true, force: true });
		} catch { /* A concurrently removed session directory is fine. */ }
	}
}

/**
 * Keep small tool output untouched; spill oversized output to a readable file and return a
 * bounded head/tail preview with the original line and byte counts.
 */
export function guardToolOutput(text: string, options: ToolOutputOptions = {}): ToolOutputResult | undefined {
	const totalBytes = Buffer.byteLength(text, "utf8");
	const lines = text.split(/\r?\n/);
	const totalLines = lines.length;
	if (totalLines <= TOOL_OUTPUT_LINE_LIMIT && totalBytes <= TOOL_OUTPUT_BYTE_LIMIT) return undefined;

	const failed = options.failed === true;
	const headCount = Math.min(failed ? HEAD_LINES_ERROR : HEAD_LINES_OK, totalLines);
	const tailCount = Math.min(failed ? TAIL_LINES_ERROR : TAIL_LINES_OK, Math.max(0, totalLines - headCount));
	const head = lines.slice(0, headCount);
	const tail = tailCount ? lines.slice(lines.length - tailCount) : [];
	const omittedLines = Math.max(0, totalLines - headCount - tailCount);

	const rootDir = options.rootDir ?? DEFAULT_TOOL_OUTPUT_ROOT;
	const savedTo = toolOutputPath(rootDir, options.sessionId ?? "session", options.toolCallId ?? "tool");
	fs.mkdirSync(path.dirname(savedTo), { recursive: true, mode: 0o700 });
	fs.writeFileSync(savedTo, text, { encoding: "utf8", mode: 0o600 });
	pruneOldOutputs(rootDir);

	const selectedCount = Math.max(1, head.length + tail.length);
	const contentBudget = Math.max(512, TOOL_OUTPUT_BYTE_LIMIT - PREVIEW_BUDGET_RESERVE - selectedCount);
	// Give short lines only the bytes they need; share the remainder among longer lines.
	const lengths = [...head, ...tail].map(line => Buffer.byteLength(line)).sort((a, b) => a - b);
	let remaining = contentBudget;
	let perLine = MAX_LINE_BYTES;
	for (let i = 0; i < lengths.length; i++) {
		const share = Math.floor(remaining / (lengths.length - i));
		if (lengths[i] > share) { perLine = Math.min(perLine, share); break; }
		remaining -= lengths[i];
	}
	const singleErrorLine = failed && totalLines === 1;
	const headPreview = head.map(line => truncateUtf8(line, perLine, singleErrorLine));
	const tailPreview = tail.map(line => truncateUtf8(line, perLine, failed));
	const marker = `[输出已截断 totalLines=${totalLines} totalBytes=${totalBytes} omittedLines=${omittedLines} preview≤${TOOL_OUTPUT_LINE_LIMIT}行/${TOOL_OUTPUT_BYTE_LIMIT}B 单行≤${perLine}B，完整输出分段读取 savedTo: ${savedTo}]`;
	const preview = omittedLines > 0
		? [...headPreview, marker, ...tailPreview].join("\n")
		: [...headPreview, ...tailPreview, marker].join("\n");
	return { preview, savedTo, totalLines, totalBytes, omittedLines };
}

function failedResult(event: ToolResultEvent): boolean {
	if (event.isError) return true;
	const structured = event.structuredContent;
	if (!structured || typeof structured !== "object" || Array.isArray(structured)) return false;
	const exitCode = (structured as Record<string, unknown>).exitCode ?? (structured as Record<string, unknown>).exit_code;
	return typeof exitCode === "number" && exitCode !== 0;
}

export interface ToolOutputGuardExtension {
	name: string;
	hidden: boolean;
	factory: (pi: ExtensionAPI) => void;
}

/** Host extension: spill oversized textual tool results before they are written back to the model. */
export function toolOutputGuard(rootDir?: string): ToolOutputGuardExtension {
	const factory = (pi: ExtensionAPI) => {
		pi.on("tool_result", (event, ctx): ToolResultEventResult | undefined => {
			type ContentBlock = ToolResultEvent["content"][number];
			const isText = (block: ContentBlock): block is Extract<ContentBlock, { type: "text" }> => block.type === "text";
			const texts = event.content.filter(isText).map(block => block.text);
			if (!texts.length) return;
			const result = guardToolOutput(texts.join("\n"), {
				rootDir,
				sessionId: ctx.sessionManager.getSessionId(),
				toolCallId: event.toolCallId,
				failed: failedResult(event),
			});
			if (!result) return;
			const images = event.content.filter(block => !isText(block));
			return { content: [{ type: "text", text: result.preview }, ...images] };
		});
	};
	return { name: "tool-output-guard", hidden: true, factory };
}
