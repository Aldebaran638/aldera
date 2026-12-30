import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";

const root = path.dirname(import.meta.dirname);
const files = ["run.sh", "run-test.sh"];
for (const folder of ["server", "tools", "test"]) {
  for (const name of fs.readdirSync(path.join(root, folder), {recursive: true})) {
    if (/\.(mjs|mts|sh)$/.test(name)) files.push(path.join(folder, name));
  }
}
for (const file of files) {
  if (file === "test/architecture.mjs") continue;
  const source = fs.readFileSync(path.join(root, file), "utf8");
  assert.doesNotMatch(source, /source-resolver\.ts|\.\.\/packages\/|@earendil-works\/pi-[\w-]+\//, file);
  if (file !== "server/agent/pi.mts" && file !== "tools/prepare-service.mjs") assert.doesNotMatch(source, /@local\/pi-runtime|@aldebaran638\/pi-runtime/, file);
  if (!file.startsWith("server/")) continue;
  assert.doesNotMatch(source, /@earendil-works\//, file);
  for (const [,ref] of source.matchAll(/(?:from\s+|import\(|new URL\()["'](\.[^"']+)["']/g)) {
    const target = path.resolve(root, path.dirname(file), ref);
    assert.ok(target.startsWith(root + path.sep) && fs.existsSync(target), file + " -> " + ref);
  }
}
assert.ok(fileURLToPath(import.meta.resolve("@aldebaran638/pi-runtime")).startsWith(root + "/node_modules/"));
console.log("PASS platform imports and installed SDK boundary");

// Native module boundaries: routes may not touch private stores directly, and migrated service
// implementations must be entered through their fixed package/protocol boundary.
const serverFiles = fs.readdirSync(path.join(root, "server"), { recursive: true })
  .filter(name => /\.(mts|mjs)$/.test(name))
  .map(name => path.join("server", name));
const internalStores = new Set([
  "ideas-store.mts", "tool-feedback-store.mts", "skill-store.mts", "delivery-store.mts",
  "lab-trace-store.mts", "prompt-history.mts", "prompt-layers.mts", "prompt-source-history.mts",
]);
const usagePackageAdapters = new Set(["server/usage/local-ledger.mts", "server/usage/channel-quota.mts"]);
const importRefs = source => [...source.matchAll(/(?:from\s+|import\s*\(|require\s*\()\s*["']([^"']+)["']/g)].map(match => match[1]);

const facade = fs.readFileSync(path.join(root, "server/apps.mts"), "utf8");
for (const ref of importRefs(facade)) {
  if (!ref.startsWith(".")) continue;
  assert.match(ref, /^\.\/native\/|^\.\/usage\/local-ledger\.mts$/, `server/apps.mts must stay a thin native facade, found ${ref}`);
}

for (const file of serverFiles) {
  const source = fs.readFileSync(path.join(root, file), "utf8");
  const refs = importRefs(source);
  for (const ref of refs) {
    if (!ref.startsWith(".")) {
      if (ref.startsWith("@aldebaran638/usage-hub")) {
        assert.ok(usagePackageAdapters.has(file), `usage-hub package only through platform adapters: ${file} -> ${ref}`);
      }
      continue;
    }
    const target = path.resolve(root, path.dirname(file), ref);
    const targetRel = path.relative(root, target);
    assert.ok(!/(?:^|\/)apps\/(?:usage-hub|search-gateway|browser-gateway|cockpit-gateway|terminal-gateway)\//.test(targetRel), `${file} must not import a migrated service implementation: ${ref}`);
    if (internalStores.has(path.basename(targetRel))) {
      assert.equal(path.dirname(path.resolve(root, file)), path.dirname(target), `${file} must not cross module boundary into ${ref}`);
    }
  }
  if (file.startsWith("server/native/routes/")) {
    assert.doesNotMatch(source, /\b(?:writeFile|writeFileSync|appendFile|appendFileSync|rename|renameSync|rmSync|unlink|unlinkSync|mkdir|mkdirSync|copyFile|copyFileSync|createWriteStream|truncateSync|ftruncateSync)\s*\(/,
      `${file} must mutate storage through a feature API, not directly`);
    assert.doesNotMatch(source, /from\s+["']node:(?:child_process|worker_threads)["']/, `${file} must not spawn processes directly`);
  }
}
console.log("PASS native module boundaries, private-store imports, and migrated plugin guards");
