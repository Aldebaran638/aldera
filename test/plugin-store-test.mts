import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { PluginStore } from "../server/plugins/store.mts";
import { clock, fixture, release } from "./plugin-fixture.mts";

test("private installs survive reopening and never execute on install", t => {
	const store = fixture(t);
	const { pin, bytes } = release();
	assert.throws(() => store.install("other", bytes, pin));
	assert.deepEqual(fs.readdirSync(store.root), []);
	store.install(pin.source, bytes, pin);
	const next = release({ ...clock, id: "alarm", name: "Alarm", service: { ...clock.service, mode: "managed", runtime: "node22", entry: "service/start.mjs" } }, "throw Error('never run')");
	store.install(next.pin.source, next.bytes, next.pin);
	const reopened = new PluginStore(store.root);
	assert.equal(reopened.list().length, 2);
	const a = reopened.open("clock");
	const b = reopened.open("alarm");
	assert.equal(fs.statSync(a.data).mode & 0o777, 0o700);
	assert.notEqual(a.data, b.data);
	fs.writeFileSync(path.join(a.data, "keep"), "1");
	assert.throws(() => reopened.install(pin.source, bytes, pin), /conflict/);
	assert.equal(fs.readFileSync(path.join(a.data, "keep"), "utf8"), "1");
	assert.deepEqual(fs.readdirSync(b.data), []);
	assert.throws(() => reopened.open("../clock"));
	fs.writeFileSync(path.join(b.versionDir, "service/start.mjs"), "changed");
	assert.throws(() => reopened.open("alarm"), /changed/);
	assert.deepEqual(reopened.open("clock").manifest, clock);
});

test("ignore interrupted staging, reject symlink destinations and unsafe roots", t => {
	const store = fixture(t);
	const { pin, bytes } = release();
	fs.mkdirSync(path.join(store.root, ".install-interrupted"));
	assert.deepEqual(store.list(), []);
	fs.symlinkSync(store.root, path.join(store.root, "clock"));
	assert.throws(() => store.install(pin.source, bytes, pin), /Unsafe/);
	fs.chmodSync(store.root, 0o755);
	assert.throws(() => store.list(), /Unsafe/);
});
