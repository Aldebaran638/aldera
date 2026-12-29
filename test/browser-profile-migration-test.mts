// Isolated profile backup/migration/rollback with lock checks, test site and scripted gateway operations.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
import test from "node:test";
import { createGateway } from "../apps/browser-gateway/test/helpers.ts";
import { backupProfile, migrateBrowserProfile, profileInUse, rollbackBrowserProfile } from "../tools/browser-profile-migrate.mjs";
import { BrowserHost } from "../server/browser/browser.mts";

const chromium = "/home/aldebaran/.cache/ms-playwright/chromium-1234/chrome-linux64/chrome";

test("profile backup, gateway migration, lock guard and rollback preserve test-site login", { timeout: 180000 }, async t => {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "browser-profile-migration-"));
	const legacyProfile = path.join(root, "legacy-profile");
	const gatewayData = path.join(root, "gateway-data");
	const gatewayProfile = path.join(gatewayData, "chromium-profile");
	const backupRoot = path.join(root, "backups");
	process.env.PI_MOBILE_BROWSER_PROFILE = legacyProfile;
	process.env.CHROME_BIN = chromium;
	t.after(() => { fs.rmSync(root, { recursive: true, force: true }); });

	const site = http.createServer((req, res) => {
		res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
		if (req.url === "/login") {
			res.end(`<!doctype html><title>Login</title><h1>登录</h1><input id="user" placeholder="Name"><button id="go">Sign in</button><p id="out"></p><script>
				document.getElementById('go').onclick=()=>{const v=document.getElementById('user').value;localStorage.setItem('u',v);document.cookie='sessionid=profile-proof; path=/; max-age=86400';document.getElementById('out').textContent='welcome '+v;};
				if(localStorage.getItem('u'))document.getElementById('out').textContent='welcome '+localStorage.getItem('u');
			</script>`);
		} else {
			res.end(`<!doctype html><title>Who</title><h1>身份</h1><p id="status"></p><script>
				document.getElementById('status').textContent='user='+localStorage.getItem('u')+' cookieHasSession='+String(document.cookie.includes('sessionid=profile-proof'));
			</script>`);
		}
	});
	site.listen(0, "127.0.0.1");
	await once(site, "listening");
	const base = `http://127.0.0.1:${(site.address() as { port: number }).port}`;
	t.after(() => { site.closeAllConnections?.(); site.close(); });

	// 1. Legacy browser logs into the test site and flushes its isolated profile.
	fs.mkdirSync(legacyProfile, { recursive: true, mode: 0o700 });
	const legacy = new BrowserHost();
	await legacy.open("legacy-session", `${base}/login`);
	let snap: any = await legacy.snapshot("legacy-session");
	const nameRef = snap.elements.find((item: any) => item.label === "Name")?.ref;
	const goRef = snap.elements.find((item: any) => item.label === "Sign in" || item.text === "Sign in")?.ref;
	assert.ok(nameRef && goRef);
	await legacy.fill("legacy-session", nameRef, "alice");
	await legacy.click("legacy-session", goRef);
	await new Promise(resolve => setTimeout(resolve, 800));
	await new Promise(resolve => setTimeout(resolve, 1200));
	await legacy.shutdown();
	assert.equal(await profileInUse(legacyProfile), false);
	assert.ok(fs.readdirSync(legacyProfile).length > 2);

	// 2. Backup and migrate a copy; source remains untouched for rollback.
	const backup = await backupProfile({ source: legacyProfile, backupRoot });
	assert.ok(fs.existsSync(backup.backup));
	assert.ok(backup.files > 0);
	const record = await migrateBrowserProfile({ source: legacyProfile, target: gatewayProfile, backupRoot });
	assert.equal(record.source, path.resolve(legacyProfile));
	assert.equal(record.target, path.resolve(gatewayProfile));
	assert.ok(fs.existsSync(record.backup));
	assert.ok(fs.existsSync(legacyProfile), "source profile kept for rollback");
	assert.ok(fs.existsSync(gatewayProfile));
	assert.equal(await profileInUse(gatewayProfile), false);

	// 3. Start the independent gateway on the migrated copy and run scripted model/browser operations.
	const gw = await createGateway({ dataDir: gatewayData, env: { CHROME_BIN: chromium } });
	try {
		const created = await gw.api("POST", "/api/v1/sessions", { label: "migration-script" });
		const sessionId = created.body.session.id;
		assert.equal((await gw.api("POST", `/api/v1/sessions/${sessionId}/open`, { url: `${base}/whoami` })).status, 200);
		const extracted = await gw.api("POST", `/api/v1/sessions/${sessionId}/extract`, {});
		assert.equal(extracted.status, 200, JSON.stringify(extracted.body));
		assert.match(extracted.body.content, /user=alice/);
		assert.match(extracted.body.content, /cookieHasSession=true/);
		// Scripted model continues navigating and reading pages without logging in again.
		assert.equal((await gw.api("POST", `/api/v1/sessions/${sessionId}/navigate`, { url: `${base}/login` })).status, 200);
		const snapShot = await gw.api("POST", `/api/v1/sessions/${sessionId}/extract`, {});
		assert.match(snapShot.body.content, /welcome alice/);
		assert.equal((await gw.api("POST", `/api/v1/sessions/${sessionId}/screenshot`, { format: "png" })).status, 200);

		// A running profile cannot be copied or migrated as source/target.
		assert.equal(await profileInUse(gatewayProfile), true);
		await assert.rejects(
			() => migrateBrowserProfile({ source: gatewayProfile, target: path.join(root, "second-target"), backupRoot }),
			/正在被进程使用|正在进行/,
		);
		await assert.rejects(() => backupProfile({ source: gatewayProfile, backupRoot }), /正在被进程使用/);
	} finally {
		await gw.stop();
	}
	assert.equal(await profileInUse(gatewayProfile), false);

	// 4. Rollback stops using the migrated target, keeps the old profile and legacy browser still works.
	const rolled = await rollbackBrowserProfile({ recordPath: record.recordPath });
	assert.equal(rolled.source, path.resolve(legacyProfile));
	assert.ok(fs.existsSync(legacyProfile));
	assert.equal(fs.existsSync(gatewayProfile), false);
	assert.ok(rolled.retired && fs.existsSync(rolled.retired));
	const fallback = new BrowserHost();
	await fallback.open("fallback-session", `${base}/whoami`);
	const fallbackSnap: any = await fallback.snapshot("fallback-session");
	assert.match(String(fallbackSnap.text), /user=alice/);
	assert.match(String(fallbackSnap.text), /cookieHasSession=true/);
	await fallback.shutdown();
});
