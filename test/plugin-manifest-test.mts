import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseManifest } from "../server/plugins/manifest.mts";

const clock = parseManifest(JSON.parse(readFileSync(new URL("./fixtures/plugin-clock/plugin.json", import.meta.url), "utf8")));
const node = {
	...clock, id: "monitor", name: "Monitor",
	service: { ...clock.service, kind: "node-agent", mode: "managed", transport: "socket", runtime: "node22", entry: "service/start.mjs" },
	tools: [], permissions: ["node:manage"],
	entries: [{ id: "status", slot: "apps", page: "ui/status.html", title: "Status", permissions: ["node:manage"] }],
};

test("external tool-only service and managed node with UI", () => {
	assert.equal(clock.entries.length, 0);
	assert.deepEqual(parseManifest(node), node);
});

test("reject incompatible, ambiguous or unsafe manifests", () => {
	for (const patch of [
		{ version: "latest" }, { publisher: "../root" }, { protocol: { min: 2, max: 3 } }, { dataDir: "/tmp" },
		{ data: { version: 0 } }, { scripts: { install: "run" } }, { tools: [] }, { tools: [...clock.tools, ...clock.tools] },
		{ service: { ...clock.service, token: "secret" } }, { service: { ...clock.service, health: "//host" } },
		{ service: { ...clock.service, entry: "service/run.mjs" } }, { service: { ...node.service, entry: "../run.mjs" } },
		{ permissions: ["*"] }, { permissions: ["node:manage"] }, { entries: node.entries },
		{ permissions: ["workspace:write"], tools: [{ ...clock.tools[0], permissions: ["workspace:write"] }] },
	]) assert.throws(() => parseManifest({ ...clock, ...patch }));
});
