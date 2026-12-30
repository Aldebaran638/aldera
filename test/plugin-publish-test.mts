// Publish the checked-out packages into an isolated signed mirror and install every release.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { catalog, catalogBundle } from "../server/plugins/official-catalog.mts";
import { localPackage } from "../server/plugins/local-catalog.mts";
import { PluginRuntime } from "../server/plugins/runtime.mts";
import { fixture } from "./plugin-fixture.mts";

const root = path.join(import.meta.dirname, "..");

function keypair(dir: string) {
	const pair = generateKeyPairSync("ed25519");
	const privateFile = path.join(dir, "signing.pem");
	fs.writeFileSync(privateFile, pair.privateKey.export({ type: "pkcs8", format: "pem" }),
		{ mode: 0o600 });
	fs.chmodSync(privateFile, 0o600);
	return { privateFile, publicPem: pair.publicKey.export({ type: "spki", format: "pem" }).toString() };
}

test("publish tool signs all five checked-out packages and installs only verified copies", t => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "publish-"));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
	const out = path.join(dir, "catalog");
	const { privateFile, publicPem } = keypair(dir);
	execFileSync(process.execPath, [path.join(root, "tools/publish-plugins.mjs"), privateFile, out], { cwd: root });
	process.env.ALDERA_CATALOG_DIR = out;
	process.env.ALDERA_CATALOG_PUBLIC_KEY = publicPem;
	t.after(() => { delete process.env.ALDERA_CATALOG_DIR; delete process.env.ALDERA_CATALOG_PUBLIC_KEY; });
	const list = catalog();
	assert.equal(list.length, 5);
	assert.ok(list.every(entry => entry.status === "available" && /^[a-f0-9]{64}$/.test(entry.sha256 ?? "")));
	const runtime = new PluginRuntime(fixture(t));
	for (const entry of list) {
		const bundle = catalogBundle(entry.id, entry.sha256);
		assert.equal(bundle.pin.sha256, localPackage(entry.id, root).pin.sha256);
		runtime.install(bundle.pin.source, bundle.bytes, bundle.pin);
	}
	assert.deepEqual(runtime.details().map(item => item.id).sort(), ["browser", "cockpit", "containers", "search", "terminal"]);
	assert.ok(runtime.details().every(item => item.state === "disabled" && !item.remembered && item.entries.every(entry => !entry.granted) && item.tools.every(tool => !tool.granted)));
});

test("publish tool refuses unreadable keys and wrong keys cannot verify the mirror", t => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "publish-bad-"));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
	const { privateFile, publicPem } = keypair(dir);
	fs.chmodSync(privateFile, 0o644);
	assert.throws(() => execFileSync(process.execPath, [path.join(root, "tools/publish-plugins.mjs"), privateFile, path.join(dir, "out")], { cwd: root, stdio: "pipe" }), /0600/);
	fs.chmodSync(privateFile, 0o600);
	const out = path.join(dir, "out");
	execFileSync(process.execPath, [path.join(root, "tools/publish-plugins.mjs"), privateFile, out], { cwd: root, stdio: "pipe" });
	process.env.ALDERA_CATALOG_DIR = out;
	process.env.ALDERA_CATALOG_PUBLIC_KEY = generateKeyPairSync("ed25519").publicKey.export({ type: "spki", format: "pem" }).toString();
	t.after(() => { delete process.env.ALDERA_CATALOG_DIR; delete process.env.ALDERA_CATALOG_PUBLIC_KEY; });
	assert.throws(catalog, /Untrusted/);
	assert.ok(publicPem.includes("BEGIN PUBLIC KEY"));
});
