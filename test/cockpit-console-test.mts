import {connect} from './cockpit-fixture.mts';
import {plugins} from '../server/plugins/runtime.mts';
// End-to-end broker with private fixture credentials. No contact with a real Cockpit.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appResponse } from "../server/apps.mts";

test("Pi console: grant, pairing, scoped requests, no retry after desktop takeover or revocation", async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "pi-console-"));
	process.env.COCKPIT_WEB_STATE_DIR = dir;
	process.env.PI_MOBILE_QUOTA_DIR = dir;
	process.env.PI_MOBILE_USAGE_FILE = join(dir, "unused");
	const grant = "pm1_" + "a".repeat(64),
		token = "b".repeat(64);
	const file = join(dir, "mobile.grant");
	await writeFile(file, grant, { mode: 0o600 });
	let pairs = 0,
		writes = 0,
		valid = true;
	const cp = http.createServer(async (req, res) => {
		let text = "";
		for await (const chunk of req) text += chunk;
		if (req.url === "/api/mobile/snapshot") {
			assert.equal(req.headers.authorization, `Bearer ${grant}`);
			return res.end('{"running":true,"accounts":[]}');
		}
		if (req.url === "/")
			return res.end(
				'<meta name="pi-embed" content="1"><script src="/assets/test.js"></script><link href="/assets/test.css">',
			);
		if (req.url?.startsWith("/assets/")) return res.end("x".repeat(300000));
		if (req.url === "/api/pair") {
			assert.equal(
				JSON.parse(text).code,
				await readFile(join(dir, "code"), "utf8"),
			);
			pairs++;
			valid = true;
			return res.end(JSON.stringify({ token }));
		}
		assert.equal(req.headers.authorization, `Bearer ${token}`);
		if (!valid) return res.writeHead(401).end();
		if (req.url === "/api/accounts") return res.end(JSON.stringify({refresh_token:"private-marker"}));
		if (req.url === "/api/overview") return res.end("{}");
		assert.equal(req.url, "/api/platforms/codex/import");
		assert.equal(req.method, "POST");
		assert.equal(text, '{"json":"fixture"}');
		writes++;
		res.end('{"imported":1}');
	});
	cp.listen(0, "127.0.0.1");
	await once(cp, "listening");
	const address = cp.address();
	assert.ok(address && typeof address !== "string");
	const mobile = http.createServer(async (req, res) => {
		const result = await appResponse(
			req,
			new URL(req.url!, "http://localhost"),
			req.headers.authorization ? "authenticated" : "anonymous",
		);
		res.writeHead(result.code).end(JSON.stringify(result.body));
	});
	mobile.listen(0, "127.0.0.1");
	await once(mobile, "listening");
	const target = mobile.address();
	assert.ok(target && typeof target !== "string");
	t.after(async () => {
		mobile.close();
		cp.close();
		await rm(dir, { recursive: true, force: true });
	});
	const post = async (
		body: object,
		status = 200,
		headers: Record<string, string> = {},
	) => {
		const res = await fetch(
			`http://127.0.0.1:${target.port}/api/apps/cockpit/console`,
			{
				method: "POST",
				headers: {
					authorization: "Bearer pi",
					"content-type": "application/json",
					...headers,
				},
				body: JSON.stringify(body),
			},
		);
		const text = await res.text();
		assert.equal(res.status, status, text);
		assert.ok(!text.includes(grant) && !text.includes(token));
		return JSON.parse(text);
	};
	const open = { kind: "open" };
	await post(open,403);
	const {origin,token:adapter} = await connect(t,address.port,file);
	assert.equal((await fetch(origin+'/healthz')).status,401);
	await post(open,403);
	assert.throws(()=>plugins.grantPage('cockpit','manage',['quota:read']));
	plugins.grantPage('cockpit','manage',['cockpit:manage']);
	await post(open, 403, { authorization: "" });
	await post(open, 403, { origin: "https://foreign.invalid" });
	await writeFile(join(dir, "code"), "manual");
	await post(open, 503);
	assert.equal(await readFile(join(dir, "code"), "utf8"), "manual");
	await unlink(join(dir, "code"));
	const [a, b] = await Promise.all([post(open), post(open)]);
	assert.equal(a.lease, b.lease);
	assert.equal(Buffer.from(a.script,"base64").length,300000);
	assert.equal(pairs, 1);
	const call = {
		kind: "api",
		lease: a.lease,
		path: "/api/platforms/codex/import",
		method: "POST",
		payload: '{"json":"fixture"}',
	};
	for (const path of [
		"/api/lock",
		"/api/pair",
		"/api/keys/../pair",
		"/api/logs/%2e%2e/pair",
		"https://other.invalid",
		"/api/mobile/change",
	])
		await post({ ...call, path }, 400);
	await post({kind:"api",lease:a.lease,path:"/api/accounts",method:"GET"},403);
	assert.equal((await post(call)).body.imported, 1);
	valid = false;
	await post(call, 409);
	await post(call, 409);
	assert.equal(pairs, 1);
	assert.equal(writes, 1);
	const next = await post(open);
	assert.notEqual(next.lease, a.lease);
	await post(call, 409);
	plugins.revokePage('cockpit','manage');
	await post({...call,lease:next.lease},403);
	plugins.grantPage('cockpit','manage',['cockpit:manage']);
	await post({...call,lease:next.lease},409);
	const fresh = await post(open);
	for (const value of [grant,token,adapter]) assert.ok(!JSON.stringify(plugins.details()).includes(value));
	await unlink(file);
	await post({ ...call, lease: fresh.lease }, 403);
	assert.equal(writes, 1);
});
