// Reading preferences are owned by the search plugin; the host only keeps a process cache and performs model extraction.
import { plugins } from "../plugins/runtime.mts";

export interface ReadingSettings { enabled: boolean; model: string; auto: boolean; threshold: number; }

const defaults: ReadingSettings = { enabled: false, model: "", auto: false, threshold: 12000 };
let cached: ReadingSettings = defaults;

function valid(data: unknown): data is ReadingSettings {
	if (!data || typeof data !== "object" || Array.isArray(data)) return false;
	const value = data as Record<string, unknown>;
	return typeof value.enabled === "boolean" && typeof value.auto === "boolean" && typeof value.model === "string" &&
		value.model.length <= 512 && (!value.enabled || /^[^\s/]+\/\S+$/.test(value.model)) &&
		typeof value.threshold === "number" && Number.isInteger(value.threshold) && value.threshold >= 1000 && value.threshold <= 120000;
}

function parseEnvelope(raw: string): ReadingSettings | undefined {
	try {
		const parsed: unknown = JSON.parse(raw);
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
		const body = (parsed as Record<string, unknown>).body;
		return valid(body) ? body : undefined;
	} catch { return undefined; }
}

export function readingSettings(): ReadingSettings { return cached; }

export async function loadReadingSettings(): Promise<ReadingSettings> {
	try {
		const raw = await plugins.invoke("search", JSON.stringify({ tool: "reading_settings", input: { op: "get" } }));
		const settings = parseEnvelope(raw);
		if (settings) cached = settings;
	} catch { /* An unavailable optional plugin must not enable model calls. */ }
	return cached;
}

export function saveReading(data: unknown) {
	if (!valid(data)) return { code: 400, body: { error: "请选择模型并检查字数阈值" } };
	cached = { enabled: data.enabled, model: data.model, auto: data.auto, threshold: data.threshold };
	return { code: 200, body: cached };
}

export async function saveReadingSettings(data: unknown) {
	const local = saveReading(data);
	if (local.code !== 200) return local;
	try {
		const raw = await plugins.invoke("search", JSON.stringify({ tool: "reading_settings", input: { op: "save", settings: local.body } }));
		const settings = parseEnvelope(raw);
		if (settings) cached = settings;
		return { code: 200, body: cached };
	} catch {
		return { code: 503, body: { error: "搜索插件未连接" } };
	}
}
