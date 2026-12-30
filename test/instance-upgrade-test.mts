// Verify current-instance upgrade snapshots are atomic, reviewable and idempotent.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createUpgradeSnapshot, readUpgradeSnapshot, saveUpgradeSnapshot } from "../server/instance-upgrade.mts";

test("current instance snapshot preserves enabled state and explicit removals without replay", () => {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "aldera-upgrade-"));
	try {
		const snapshot = createUpgradeSnapshot(root, [
			{ id: "terminal", version: "1.0.0", digest: "b".repeat(64), enabled: true },
			{ id: "browser", version: "1.1.2", digest: "a".repeat(64), enabled: false },
		], ["search"], ["unrecognized-service"]);
		saveUpgradeSnapshot(root, snapshot);
		const restored = readUpgradeSnapshot(root);
		assert.deepEqual(restored?.plugins.map(item => [item.id, item.enabled]), [["browser", false], ["terminal", true]]);
		assert.deepEqual(restored?.removed, ["search"]);
		assert.deepEqual(restored?.unknown, ["unrecognized-service"]);
		const before = fs.readFileSync(path.join(root, "upgrade-snapshot.json"), "utf8");
		saveUpgradeSnapshot(root, snapshot);
		assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, "upgrade-snapshot.json"), "utf8")), JSON.parse(before));
		fs.writeFileSync(path.join(root, "upgrade-snapshot.json"), "{}");
		assert.throws(() => readUpgradeSnapshot(root), /Invalid upgrade snapshot/);
	} finally { fs.rmSync(root, { recursive: true, force: true }); }
});
