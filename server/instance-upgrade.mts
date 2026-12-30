// Current-instance upgrade snapshot: records known state without enabling, probing or replaying anything.
import fs from "node:fs";
import path from "node:path";

export type UpgradePlugin = { id: string; version: string; digest: string; enabled: boolean };
export type UpgradeSnapshot = { schema: 1; createdAt: string; plugins: UpgradePlugin[]; removed: string[]; unknown: string[] };

export function snapshotPath(root: string) {
	return path.join(root, "upgrade-snapshot.json");
}

/** Build an idempotent snapshot from the current instance's explicit state. */
export function createUpgradeSnapshot(root: string, plugins: readonly UpgradePlugin[], removed: readonly string[], unknown: readonly string[] = []) {
	const unique = (values: readonly string[]) => [...new Set(values)].sort();
	return { schema: 1 as const, createdAt: new Date().toISOString(), plugins: [...plugins].sort((a, b) => a.id.localeCompare(b.id)), removed: unique(removed), unknown: unique(unknown) } satisfies UpgradeSnapshot;
}

/** Atomically save the snapshot; a failed write leaves the previous instance state intact. */
export function saveUpgradeSnapshot(root: string, snapshot: UpgradeSnapshot) {
	fs.mkdirSync(root, { recursive: true, mode: 0o700 });
	const file = snapshotPath(root);
	const temporary = `${file}.tmp`;
	fs.writeFileSync(temporary, `${JSON.stringify(snapshot)}\n`, { mode: 0o600 });
	fs.renameSync(temporary, file);
}

/** Read a snapshot for review; malformed state is surfaced instead of silently migrated. */
export function readUpgradeSnapshot(root: string): UpgradeSnapshot | undefined {
	const file = snapshotPath(root);
	if (!fs.existsSync(file)) return undefined;
	const value: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
	if (!isSnapshot(value)) throw new Error("Invalid upgrade snapshot");
	return value;
}

function isSnapshot(value: unknown): value is UpgradeSnapshot {
	if (!value || typeof value !== "object") return false;
	const record = value as Record<string, unknown>;
	if (record.schema !== 1 || typeof record.createdAt !== "string" || !Array.isArray(record.plugins) || !Array.isArray(record.removed) || !Array.isArray(record.unknown)) return false;
	return record.plugins.every(item => {
		if (!item || typeof item !== "object") return false;
		const plugin = item as Record<string, unknown>;
		return typeof plugin.id === "string" && typeof plugin.version === "string" && typeof plugin.digest === "string" && typeof plugin.enabled === "boolean";
	}) && record.removed.every(item => typeof item === "string") && record.unknown.every(item => typeof item === "string");
}
