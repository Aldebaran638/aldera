// Adapter against a real isolated Browser Gateway: session mapping, tools, takeover, upload and download.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createGateway, startMockSite } from "../apps/browser-gateway/test/helpers.ts";
import { GatewayBrowserHost } from "../server/browser/gateway-host.mts";
import { PluginRuntime } from "../server/plugins/runtime.mts";
import { PluginStore } from "../server/plugins/store.mts";

test("gateway browser adapter maps sessions, tools, takeover and transfers", { timeout: 180000 }, async t => {
	const site = await startMockSite();
	const gw = await createGateway();
	t.after(async () => { await gw.cleanup(); await site.close(); });
	const runtime = new PluginRuntime(new PluginStore(fs.mkdtempSync(path.join(os.tmpdir(), "aldera-browser-"))));
	const bytes = fs.readFileSync(path.join(import.meta.dirname, "../apps/browser-gateway/aldera/browser.plugin.json"));
	const manifest = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "../apps/browser-gateway/aldera/plugin.json"), "utf8"));
	const pin = {
		publisher: manifest.publisher, id: manifest.id, version: manifest.version, source: "fixture:gateway",
		sha256: createHash("sha256").update(bytes).digest("hex"),
	};
	runtime.install(pin.source, bytes, pin);
	await runtime.connectExternal("browser", { transport: "http", origin: gw.base }, gw.token);
	const transfers: { session: string; client: string; event: any }[] = [];
	const host = new GatewayBrowserHost(() => runtime.connection("browser"));
	host.onTransfer = (session, client, _pageId, event) => { transfers.push({ session, client, event }); };
	assert.equal(host.available(), true);

	const sid = "mobile-session-one";
	await host.restore(sid);
	const page = await host.open(sid, `${site.base}/login`);
	assert.ok(page.id);
	const snap: any = await host.snapshot(sid);
	assert.match(snap.text, /登录/);
	const user = snap.elements.find((item: any) => item.label.includes("用户名"));
	assert.ok(user?.ref && /^r\d+$/.test(user.ref));
	await host.fill(sid, user.ref, "adapter-user");
	const shot = await host.screenshot(sid);
	assert.ok(Buffer.from(shot, "base64").subarray(0, 2).equals(Buffer.from([0xff, 0xd8])));

	// Separate Aldera session gets its own gateway session/tab set.
	const sid2 = "mobile-session-two";
	await host.restore(sid2);
	const page2 = await host.open(sid2, `${site.base}/second`);
	assert.notEqual(page2.id, page.id);
	assert.equal((await host.list(sid)).length, 1);
	assert.equal((await host.list(sid2))[0].url.endsWith("/second"), true);

	// Human takeover: AI is blocked in gateway, human navigation/copy/input/upload/download work.
	const loginPage = await host.open(sid, `${site.base}/upload`);
	await host.takeover(sid, "client-1");
	assert.equal(host.state(sid).controller, "client-1");
	await assert.rejects(() => host.snapshot(sid), /接管|human/i);
	assert.equal(await host.humanCopy(sid, "client-1"), "");
	await host.humanNavigate(sid, "client-1", `${site.base}/second`);
	await assert.rejects(() => host.list(sid), /接管|human/i);
	await assert.rejects(() => host.close(sid, loginPage.id), /接管|human/i);
	assert.equal(host.state(sid).pages.find((p) => p.id === loginPage.id)?.url.endsWith("/second"), true);

	const choose = new Promise<any>((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error("未收到文件选择事件")), 15000);
		const original = host.onTransfer!;
		host.onTransfer = (session, client, id, event) => {
			original(session, client, id, event);
			if (event.kind === "choose") { clearTimeout(timer); resolve(event); }
		};
	});
	const uploadPage = loginPage;
	await host.humanNavigate(sid, "client-1", `${site.base}/upload`);
	// wait frame/subscription then tap the fixed-position file input
	await host.frame(sid);
	await host.humanInput(sid, "client-1", { kind: "click", x: 60 / 390, y: 40 / 780 });
	const ticket = await choose;
	await host.upload(sid, "client-1", uploadPage.id, ticket.ticket, "note.txt", Buffer.from("adapter-file").toString("base64"));
	assert.ok(transfers.some((item) => item.event.kind === "choose"));

	// Human click on a download link is captured by gateway and surfaced as a transfer to the controller.
	await host.humanNavigate(sid, "client-1", `${site.base}/download`);
	const download = new Promise<any>((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error("未收到人工下载事件")), 15000);
		const original = host.onTransfer!;
		host.onTransfer = (session, client, id, event) => {
			original(session, client, id, event);
			if (event.kind === "download") { clearTimeout(timer); resolve(event); }
		};
	});
	await host.frame(sid);
	await host.humanInput(sid, "client-1", { kind: "click", x: 60 / 390, y: 40 / 780 });
	const file = await download;
	assert.equal(file.name, "report.txt");
	assert.ok(Buffer.from(file.data, "base64").toString("utf8").includes("report content"));

	await host.release(sid, "client-1");
	assert.equal(host.state(sid).controller, "ai");
	assert.ok(await host.snapshot(sid));

	// Disconnecting the plugin hides the remote backend; the facade falls back to the legacy host.
	await runtime.disable("browser", 0);
	assert.equal(runtime.connection("browser"), undefined);
	const fallback = new GatewayBrowserHost(() => runtime.connection("browser"));
	assert.equal(fallback.available(), false);
});
