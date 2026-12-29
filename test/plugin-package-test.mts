import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseManifest } from "../server/plugins/manifest.mts";
import { verifyPluginPackage } from "../server/plugins/package.mts";

const clock = parseManifest(JSON.parse(readFileSync(new URL("./fixtures/plugin-clock/plugin.json", import.meta.url), "utf8")));
const time = { id: clock.id, publisher: clock.publisher, version: clock.version };
const source = "https://example.test/clock";
function bundle(manifest = clock, extra: unknown[] = []) {
	const bytes = Buffer.from(JSON.stringify([["plugin.json", JSON.stringify(manifest)], ...extra]));
	const pin = { ...time, source, sha256: createHash("sha256").update(bytes).digest("hex") };
	return (installed: typeof clock[] = []) => verifyPluginPackage(source, bytes, pin, installed);
}

test("only accept independent release pin, exact publisher, id, version and final source", () => {
	const good = bundle()();
	assert.deepEqual(good.manifest, clock);
	const pin = { ...time, source, sha256: good.sha256 };
	const bytes = Buffer.from(JSON.stringify([...good.files]));
	assert.throws(() => verifyPluginPackage("other", bytes, pin, []), /source/);
	assert.throws(() => verifyPluginPackage(source, Buffer.concat([bytes, Buffer.from(" ")]), pin, []), /integrity/);
	for (const patch of [{ publisher: "fake" }, { id: "other" }, { version: "2.0.0" }]) {
		assert.throws(bundle({ ...clock, ...patch }), /identity/);
	}
});

test("reject path traversal, links, duplicates, hidden scripts and missing assets even with matching digest", () => {
	for (const path of ["../evil", "ui/../a.html", "/absolute", "C:\\evil", "ui/%2e.html", "ui/con.html", "plugin.json", "install.sh"]) {
		assert.throws(bundle(clock, [[path, "x"]]), /path/);
	}
	assert.throws(bundle(clock, [["ui/a.html", { link: "other" }]]), /bundle file/);
	assert.throws(bundle(clock, [["service/start.mjs", "x"]]), /undeclared/);
	const managed = parseManifest({ ...clock, service: { ...clock.service, mode: "managed", runtime: "node22", entry: "service/start.mjs" },
		entries: [{ id: "open", title: "Clock", slot: "composer", page: "ui/time.html", permissions: [] }] });
	const script = ["service/start.mjs", "throw Error('never execute during verification')"];
	assert.throws(bundle(managed, [script]), /Missing/);
	assert.equal(bundle(managed, [script, ["ui/time.html", "<p>time</p>"]])().files.size, 3);
});

test("id and normalized name conflicts cannot overwrite installed records", () => {
	assert.throws(() => bundle()([{ ...clock, publisher: "other", name: "Other" }]), /conflict/);
	assert.throws(() => bundle()([{ ...clock, id: "other", name: "ＣＬＯＣＫ" }]), /conflict/);
});

test("resolve exact dependencies; reject missing, mismatched, self and indirect cycles", () => {
	const dep = { ...time, id: "zone" };
	const zone = { ...clock, ...dep, name: "Zone" };
	const check = bundle({ ...clock, dependencies: [dep] });
	assert.equal(check([zone]).manifest.id, clock.id);
	assert.throws(check, /Unavailable/);
	for (const patch of [{ publisher: "other" }, { version: "2.0.0" }]) assert.throws(() => check([{ ...zone, ...patch }]), /Unavailable/);
	assert.throws(bundle({ ...clock, dependencies: [time] }), /Circular/);
	assert.throws(() => check([{ ...zone, dependencies: [time] }]), /Circular/);
});
