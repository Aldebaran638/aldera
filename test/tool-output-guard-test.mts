// Tool output spill guard: dual thresholds, byte-safe single-line clipping, failed tail priority and readable spill files.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ExtensionAPI, ExtensionContext, ToolResultEvent, ToolResultEventResult } from "../server/agent/pi.mts";
import {
	guardToolOutput,
	TOOL_OUTPUT_BYTE_LIMIT,
	TOOL_OUTPUT_LINE_LIMIT,
	toolOutputGuard,
} from "../server/agent/tool-output.mts";
import containerToolOutput from "../containers/dev/pi-config/extensions/mobile-tool-output.ts";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "aldera-tool-output-"));

function checkFiles() {
	const lines = Array.from({ length: TOOL_OUTPUT_LINE_LIMIT + 1 }, (_, index) => `line-${index}`);
	const original = lines.join("\n");
	const result = guardToolOutput(original, { rootDir: root, sessionId: "sess/1", toolCallId: "call/one" });
	assert.ok(result, "line threshold spills");
	assert.equal(result.totalLines, lines.length);
	assert.equal(result.totalBytes, Buffer.byteLength(original, "utf8"));
	assert.equal(result.omittedLines, lines.length - 50 - 30);
	assert.equal(fs.readFileSync(result.savedTo, "utf8"), original, "spill file keeps the complete text");
	assert.ok(result.savedTo.endsWith(path.join("sess_1", "call_one.log")), "path segments are sanitized");
	assert.ok(result.savedTo.startsWith(root));
	assert.ok(Buffer.byteLength(result.preview, "utf8") <= TOOL_OUTPUT_BYTE_LIMIT, "preview stays inside byte budget");
	const previewLines = result.preview.split("\n");
	assert.ok(previewLines.includes("line-0") && previewLines.includes("line-49"), "head kept");
	assert.ok(previewLines.includes("line-91") && previewLines.includes(`line-${lines.length - 1}`), "tail kept");
	assert.ok(!previewLines.includes("line-50") && !previewLines.includes("line-90"), "middle omitted");
	assert.match(result.preview, /totalLines=121/);
	assert.match(result.preview, /120行\/8192B 单行≤/);
	const long = "中文".repeat(140);
	const uneven = guardToolOutput(`${long}\n${original}`, { rootDir: root, toolCallId: "uneven" });
	assert.ok(uneven?.preview.startsWith(long));
	assert.match(result.preview, /totalBytes=\d+/);
	assert.match(result.preview, /omittedLines=41/);
	assert.match(result.preview, /savedTo: .*call_one\.log/);
}

function checkByteThresholdAndSingleLine() {
	const single = "A".repeat(TOOL_OUTPUT_BYTE_LIMIT * 2);
	const result = guardToolOutput(single, { rootDir: root, sessionId: "sess", toolCallId: "single" });
	assert.ok(result, "byte threshold spills even on one line");
	assert.equal(result.totalLines, 1);
	assert.equal(result.omittedLines, 0);
	assert.equal(result.savedTo.endsWith("single.log"), true);
	const saved = fs.readFileSync(result.savedTo, "utf8");
	assert.equal(saved, single, "complete single line is saved");
	assert.ok(Buffer.byteLength(result.preview, "utf8") <= TOOL_OUTPUT_BYTE_LIMIT, "single-line preview is clipped to byte budget");
	assert.ok(result.preview.includes("…"));
	assert.ok(result.preview.length < single.length);

	const unicode = "界".repeat(4000);
	const unicodeResult = guardToolOutput(unicode, { rootDir: root, sessionId: "sess", toolCallId: "unicode" });
	assert.ok(unicodeResult);
	assert.ok(Buffer.byteLength(unicodeResult.preview, "utf8") <= TOOL_OUTPUT_BYTE_LIMIT);
	assert.ok(!unicodeResult.preview.includes("\uFFFD"), "UTF-8 clipping never splits a code point");
	assert.equal(fs.readFileSync(unicodeResult.savedTo, "utf8"), unicode);

	const multiLines = Array.from({ length: 5 }, () => "X".repeat(5000)).join("\n");
	const multi = guardToolOutput(multiLines, { rootDir: root, sessionId: "sess", toolCallId: "multi" });
	assert.ok(multi);
	assert.ok(Buffer.byteLength(multi.preview, "utf8") <= TOOL_OUTPUT_BYTE_LIMIT, "per-line clipping keeps the total budget");
	assert.equal(fs.readFileSync(multi.savedTo, "utf8"), multiLines);
}

function checkErrorTailPriority() {
	const lines = Array.from({ length: 200 }, (_, index) => `error-line-${index}`);
	const original = lines.join("\n");
	const failed = guardToolOutput(original, { rootDir: root, sessionId: "sess", toolCallId: "failed", failed: true });
	assert.ok(failed);
	assert.equal(failed.omittedLines, 200 - 20 - 80);
	const previewLines = failed.preview.split("\n");
	assert.ok(previewLines.includes("error-line-0") && previewLines.includes("error-line-19"), "error keeps first 20 lines");
	assert.ok(previewLines.includes("error-line-120") && previewLines.includes("error-line-199"), "error keeps last 80 lines");
	assert.ok(!previewLines.includes("error-line-20") && !previewLines.includes("error-line-119"));
	assert.equal(fs.readFileSync(failed.savedTo, "utf8"), original);

	const hugeError = "stack-start-" + "x".repeat(9000) + "-FINAL_CAUSE";
	const failedLine = guardToolOutput(hugeError, { rootDir: root, sessionId: "sess", toolCallId: "failed-line", failed: true });
	assert.ok(failedLine);
	assert.ok(failedLine.preview.includes("FINAL_CAUSE"), "failed single line keeps its tail context");
	assert.ok(!failedLine.preview.includes("stack-start-"));
	assert.ok(Buffer.byteLength(failedLine.preview, "utf8") <= TOOL_OUTPUT_BYTE_LIMIT);
	assert.equal(fs.readFileSync(failedLine.savedTo, "utf8"), hugeError);

	const normal = guardToolOutput(original, { rootDir: root, sessionId: "sess", toolCallId: "normal" });
	assert.ok(normal);
	assert.equal(normal.omittedLines, 200 - 50 - 30);
	const normalLines = normal.preview.split("\n");
	assert.ok(normalLines.includes("error-line-49"));
	assert.ok(normalLines.includes("error-line-170") && normalLines.includes("error-line-199"));
	assert.ok(!normalLines.includes("error-line-50"));
}

function checkContainerExtension() {
	const handlers: ((event: ToolResultEvent, ctx: ExtensionContext) => ToolResultEventResult | undefined)[] = [];
	const pi = {
		on(event: string, handler: (event: ToolResultEvent, ctx: ExtensionContext) => ToolResultEventResult | undefined) {
			if (event === "tool_result") handlers.push(handler);
			return () => {};
		},
	} as unknown as ExtensionAPI;
	containerToolOutput(pi);
	assert.equal(handlers.length, 1);
	const text = Array.from({ length: 130 }, (_, index) => `container-row-${index}`).join("\n");
	const event = {
		type: "tool_result" as const,
		toolCallId: "container-call",
		toolName: "bash",
		input: {},
		content: [{ type: "text" as const, text }],
		isError: false,
	};
	const ctx = { sessionManager: { getSessionId: () => "container-sess" } } as unknown as ExtensionContext;
	const result = handlers[0]!(event, ctx);
	assert.ok(result?.content?.[0]?.type === "text");
	assert.match(result.content[0].text, /savedTo:/);
	const saved = path.join(os.tmpdir(), "aldera-tool-out", "container-sess", "container-call.log");
	assert.equal(fs.readFileSync(saved, "utf8"), text);
	fs.rmSync(path.dirname(saved), { recursive: true, force: true });
}

function checkExtensionHook() {
	assert.equal(guardToolOutput("small output", { rootDir: root }), undefined, "small output is untouched");
	const handlers: ((event: ToolResultEvent, ctx: ExtensionContext) => ToolResultEventResult | undefined)[] = [];
	const pi = {
		on(event: string, handler: (event: ToolResultEvent, ctx: ExtensionContext) => ToolResultEventResult | undefined) {
			if (event === "tool_result") handlers.push(handler);
			return () => {};
		},
	} as unknown as ExtensionAPI;
	const extension = toolOutputGuard(root);
	extension.factory(pi);
	assert.equal(handlers.length, 1);
	const text = Array.from({ length: 130 }, (_, index) => `row-${index}`).join("\n");
	const event = {
		type: "tool_result" as const,
		toolCallId: "hook-call",
		toolName: "bash",
		input: {},
		content: [{ type: "text" as const, text }],
		isError: false,
	};
	const ctx = { sessionManager: { getSessionId: () => "hook-session" } } as unknown as ExtensionContext;
	const result = handlers[0]!(event, ctx);
	assert.ok(result?.content?.[0]?.type === "text");
	assert.match(result.content[0].text, /savedTo: .*hook-call\.log/);
	assert.equal(fs.readFileSync(path.join(root, "hook-session", "hook-call.log"), "utf8"), text);
	assert.equal(handlers[0]!({ ...event, content: [{ type: "text", text: "tiny" }] }, ctx), undefined);
}

try {
	checkFiles();
	checkByteThresholdAndSingleLine();
	checkErrorTailPriority();
	checkContainerExtension();
	checkExtensionHook();
	console.log("PASS tool-output-guard: dual thresholds, byte clipping, failed tail, spill file and hook");
} finally {
	fs.rmSync(root, { recursive: true, force: true });
}
