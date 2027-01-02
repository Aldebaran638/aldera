#!/usr/bin/env node
// Build the signed official plugin mirror from the checked-out apps/*/aldera packages.
import { createPrivateKey, sign } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { localCatalog, localPackage } from "../server/plugins/local-catalog.mts";
import { OFFICIAL_CATALOG } from "../server/plugins/official-catalog.mts";

const root = path.join(import.meta.dirname, "..");
const keyFile = path.resolve(process.argv[2] ?? path.join(os.homedir(), ".pi-mobile/catalog-signing-key.pem"));
const out = path.resolve(process.argv[3] ?? path.join(root, "catalog/plugins"));
let key;
try { key = createPrivateKey(fs.readFileSync(keyFile)); } catch { throw new Error(`Unable to read signing key: ${keyFile}`); }
if (key.asymmetricKeyType !== "ed25519") throw new Error("Plugin catalog signing key must be Ed25519");
if ((fs.statSync(keyFile).mode & 0o077) !== 0) throw new Error("Plugin catalog signing key permissions must be 0600");

const packages = new Map(localCatalog(root).map(entry => [entry.id, entry]));
const pins = [];
const files = [];
for (const item of OFFICIAL_CATALOG) {
	if (packages.get(item.id)?.status !== "available") throw new Error(`Local plugin package unavailable: ${item.id}`);
	const pkg = localPackage(item.id, root);
	const source = `${pkg.pin.id}-${pkg.pin.version}.json`;
	pins.push({ id: pkg.pin.id, publisher: pkg.pin.publisher, version: pkg.pin.version, sha256: pkg.pin.sha256, source });
	files.push([source, pkg.bytes]);
}
const index = Buffer.from(JSON.stringify(pins));
const signature = sign(null, index, key);
fs.mkdirSync(out, { recursive: true, mode: 0o755 });
function write(name, bytes) {
	const file = path.join(out, name);
	fs.writeFileSync(file, bytes);
	fs.chmodSync(file, 0o644);
}
for (const [name, bytes] of files) write(name, bytes);
const prefix = out === path.join(root, 'catalog/plugins') ? 'index-v2' : 'index';
write(`${prefix}.json`, index);
write(`${prefix}.sig`, signature);
console.log(`published ${pins.length} plugins to ${path.relative(root, out) || out}`);
