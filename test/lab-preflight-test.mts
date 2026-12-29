// Lab readiness is read-only: missing model/image becomes an explicit problem; no model switch, no trial files.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { labTrialStart, labTrialState } from "../server/lab/lab-trial.mts";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "lab-preflight-"));
const home = path.join(root, "home");
const agent = path.join(root, "agent");
const labRoot = path.join(root, "lab");
const bin = path.join(root, "bin");
for (const dir of [home, agent, labRoot, bin, path.join(agent, "skills", "minimalist-frontend-ui")]) fs.mkdirSync(dir, { recursive: true });
const old = { HOME: process.env.HOME, PI_CODING_AGENT_DIR: process.env.PI_CODING_AGENT_DIR, PI_MOBILE_LAB_DIR: process.env.PI_MOBILE_LAB_DIR, PATH: process.env.PATH };
process.env.HOME = home;
process.env.PI_CODING_AGENT_DIR = agent;
process.env.PI_MOBILE_LAB_DIR = labRoot;
process.env.PATH = `${bin}:${old.PATH ?? ""}`;
try {
	const fakeDocker = path.join(bin, "docker");
	fs.writeFileSync(fakeDocker, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
	fs.writeFileSync(path.join(agent, "skills", "minimalist-frontend-ui", "SKILL.md"), "---\nname: minimalist-frontend-ui\ndescription: fixture\n---\n");
	const models = path.join(agent, "models.json");
	const originalModels = JSON.stringify({ providers: { other: { baseUrl: "http://127.0.0.1:1/v1", api: "openai-completions", apiKey: "fixture", models: [{ id: "other-model" }] } } });
	fs.writeFileSync(models, originalModels);
	fs.writeFileSync(path.join(agent, "settings.json"), JSON.stringify({ defaultProvider: "other", defaultModel: "other-model" }));

	const before = labTrialState(labRoot);
	assert.equal(before.ready, false);
	assert.equal(before.plan, null);
	assert.ok(before.problems.some(problem => /没有 intranet 的模型/.test(problem)), before.problems.join("；"));
	assert.equal(fs.readFileSync(models, "utf8"), originalModels, "preflight does not edit the host model configuration");

	const unconfirmed = labTrialStart(labRoot, {});
	assert.equal(unconfirmed.code, 409);
	assert.match((unconfirmed.body as { error: string }).error, /明确确认/);
	assert.equal(fs.existsSync(path.join(labRoot, "library")), false, "unconfirmed start creates no batch files");

	const refused = labTrialStart(labRoot, { confirm: true });
	assert.equal(refused.code, 409);
	assert.match((refused.body as { error: string }).error, /未就绪/);
	assert.equal(fs.readFileSync(models, "utf8"), originalModels, "failed preflight never switches model");
	assert.equal(fs.existsSync(path.join(labRoot, "library")), false, "failed preflight creates no batch or trial files");
	console.log("PASS lab editing/history preflight refuses missing model and does not switch or start");
} finally {
	process.env.HOME = old.HOME;
	process.env.PI_CODING_AGENT_DIR = old.PI_CODING_AGENT_DIR;
	process.env.PI_MOBILE_LAB_DIR = old.PI_MOBILE_LAB_DIR;
	process.env.PATH = old.PATH;
	fs.rmSync(root, { recursive: true, force: true });
}
