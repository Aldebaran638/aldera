// Prompt catalog and layered setting persistence used by the native /api/apps/prompts route.
import * as fsMod from "node:fs";
import { fileSourcePath, listPromptSources } from "./prompt-sources.mts";
import { layerPaths, readLayers, resolveAll } from "./prompt-layers.mts";
import { diffText, fingerprint, listHistory } from "./prompt-history.mts";
import { listSourceHistory, recordSourceEdit, restoreSource, writeFileAtomic } from "./prompt-source-history.mts";
import { writeLayer } from "./prompt-layers.mts";

/**
 * The same shape the read returns, so a write and a following refresh cannot disagree.
 * Each setting carries the fingerprint of every layer that holds it: that is what a writer sends back to
 * prove it saw the current value.
 */
export function promptStatus(cwd: string, agentDir: string) {
	const layers = layerPaths(cwd, agentDir);
	const raw = readLayers(layers);
	const settings = resolveAll(raw).map((row) => {
		const entries: Record<string, string> = {};
		for (const name of ["global", "project", "session"] as const) {
			const entry = raw[name]?.settings[row.id];
			if (entry) entries[name] = fingerprint(entry);
		}
		return { ...row, entries };
	});
	const history = [layers.global, layers.project]
		.flatMap((file) => listHistory(file, undefined, 20))
		.map((entry) => ({ ...entry, diff: diffText(entry.before?.text ?? "", entry.after?.text ?? "") }))
		.sort((left, right) => right.at.localeCompare(left.at))
		.slice(0, 20);
	// Source-file edits keep their own history: the layer history above never touches a project file.
	const sourceHistory = listSourceHistory(agentDir, undefined, 20);
	return { sources: listPromptSources({ cwd, agentDir }), settings, history, sourceHistory };
}

/** Change one setting in one layer, or put back one version. Guards and runtime data are refused by the layer module. */
export async function writePromptSetting(body: Record<string, unknown>, cwd: string, agentDir: string) {
	const layer = body.layer;
	if (layer !== "global" && layer !== "project") return { code: 400, body: { error: "只能改个人全局层或项目层" } };
	const paths = layerPaths(cwd, agentDir);
	const file = layer === "global" ? paths.global : paths.project;
	const id = typeof body.id === "string" ? body.id : "";
	try {
		if (body.action === "edit-source") {
			// The source file itself, not a layer override: that is what the screen calls 编辑源文件.
			const target = fileSourcePath(id, cwd, agentDir);
			if (!target) return { code: 400, body: { error: "只有文件类来源可以改源文件；代码持有的说明请改对应配置项" } };
			const text = typeof body.text === "string" ? body.text : "";
			if (text.length > 200_000) return { code: 413, body: { error: "内容太长，请拆成多个文件" } };
			const before = fsMod.existsSync(target) ? fsMod.readFileSync(target, "utf8") : "";
			writeFileAtomic(target, text);
			recordSourceEdit(agentDir, { file: target, id, actor: "user", before, after: text });
			return { code: 200, body: promptStatus(cwd, agentDir) };
		}
		if (body.action === "restore-source") {
			const at = typeof body.at === "string" ? body.at : "";
			const entry = listSourceHistory(agentDir, id, 200).find((row) => row.at === at);
			if (!entry) return { code: 404, body: { error: "找不到这条版本记录" } };
			restoreSource(agentDir, entry);
			return { code: 200, body: promptStatus(cwd, agentDir) };
		}
		if (body.action === "restore") {
			const at = typeof body.at === "string" ? body.at : "";
			const entry = listHistory(file, id, 200).find((row) => row.at === at);
			if (!entry) return { code: 404, body: { error: "找不到这条版本记录" } };
			writeLayer(file, id, entry.before, { actor: "restore" });
		} else {
			const mode = body.mode;
			if (mode !== "replace" && mode !== "append" && mode !== "disable" && mode !== "revoke") {
				return { code: 400, body: { error: "mode 只能是 replace、append、disable 或 revoke" } };
			}
			const change = mode === "revoke" ? null : { mode, text: typeof body.text === "string" ? body.text : "" };
			writeLayer(file, id, change, { expect: typeof body.expect === "string" ? body.expect : undefined });
		}
	} catch (error) {
		return { code: 409, body: { error: error instanceof Error ? error.message : String(error) } };
	}
	return { code: 200, body: promptStatus(cwd, agentDir) };
}
