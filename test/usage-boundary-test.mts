// Usage Hub is consumed as a fixed-version package; server code must not reach into the source submodule.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")) as { dependencies: Record<string, string> };
const dep = pkg.dependencies["@aldebaran638/usage-hub"];
assert.match(dep, /^https:\/\/github\.com\/Aldebaran638\/usage-hub\/releases\/download\/usage-hub-v0\.1\.0\/aldebaran638-usage-hub-0\.1\.0\.tgz$/);

const installed = JSON.parse(fs.readFileSync(path.join(root, "node_modules/@aldebaran638/usage-hub/package.json"), "utf8")) as { version: string; exports: Record<string, unknown> };
assert.equal(installed.version, "0.1.0");
assert.ok(installed.exports["./ledger"] && installed.exports["./quota"]);

const ledger = await import("@aldebaran638/usage-hub/ledger");
const quota = await import("@aldebaran638/usage-hub/quota");
assert.equal(typeof ledger.aiUsageQuery, "function");
assert.equal(typeof ledger.qwenUsage, "function");
assert.equal(typeof quota.readQuotaView, "function");
assert.equal(typeof quota.refreshOpenCodeQuota, "function");
assert.equal(typeof quota.startCodex, "function");

function files(dir: string): string[] {
	return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? files(path.join(dir, entry.name)) : [path.join(dir, entry.name)]);
}
for (const file of files(path.join(root, "server")).filter(name => /\.(mts|mjs|ts)$/.test(name))) {
	const text = fs.readFileSync(file, "utf8");
	assert.doesNotMatch(text, /apps\/usage-hub\/src/, `server must not import the usage-hub source tree: ${path.relative(root, file)}`);
}
const release = fs.readFileSync(path.join(root, "server/release.mjs"), "utf8");
assert.doesNotMatch(release, /apps\/usage-hub\/(?:src|plugin\.json)/, "release snapshot must not copy usage-hub source");
console.log("PASS usage-hub fixed package dependency and server boundary");
