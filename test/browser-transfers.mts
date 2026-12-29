// Drive actual Chromium with an isolated profile and a loopback fixture, never a live login.
import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { mkdtempSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { BrowserHost } from "../server/browser/browser.mts";
import type { Transfer } from "../server/browser/files.mts";
const dir = mkdtempSync(join(tmpdir(), "pm-transfers-"));
process.env.PI_MOBILE_BROWSER_PROFILE = dir;
const app = http.createServer((req, res) => {
	if (req.url === "/download") {
		res.setHeader("Content-Disposition", "attachment; filename=sample.txt");
		res.end("sample");
		return;
	}
	res.setHeader("content-type", "text/html;charset=utf-8");
	res.end(
		`<meta name=viewport content="width=device-width"><style>*{margin:0}input,button,a{width:250px;height:60px;display:block}</style><input id=name><input type=file onchange="this.files[0].text().then(v=>document.title=v)"><a href=/download>Download</a><button onclick="window.open('/child')">Popup</button>`,
	);
});
await new Promise<void>((r) => app.listen(0, "127.0.0.1", r));
const address = app.address();
assert(address && typeof address !== "string");
const host = new BrowserHost();
const events: Transfer[] = [];
host.onTransfer = (s, c, id, event) => {
	assert.equal(s, "s");
	assert.equal(c, "c");
	events.push(event);
};
async function until(f: () => boolean | Promise<boolean>, msg: string) {
	for (let i = 0; i < 100; i++) {
		if (await f()) return;
		await delay(50);
	}
	throw Error(msg);
}
try {
	const p = await host.open("s", `http://127.0.0.1:${address.port}/`);
	host.takeover("s", "c");
	const tap = (y: number) =>
		host.humanInput("s", "c", { kind: "click", x: 0.15, y: y / 780 });
	await tap(30);
	await host.humanInput("s", "c", { kind: "text", text: "中文" });
	await host.humanInput("s", "c", { kind: "selectAll" });
	assert.equal(await host.humanCopy("s", "c"), "中文");
	await tap(90);
	await until(() => events.length > 0, "chooser");
	const request = events.shift();
	assert(request?.kind === "choose");
	await assert.rejects(
		host.upload("s", "x", p.id, request.ticket, "a", "YQ=="),
	);
	await host.upload("s", "c", p.id, request.ticket, "../a.txt", "c2FtcGxl");
	await assert.rejects(
		host.upload("s", "c", p.id, request.ticket, "a", "YQ=="),
	);
	host.release("s", "c");
	await until(async () => (await host.snapshot("s")).title === "sample", "uploaded file contents");
	assert.equal(p.title, "sample");
	host.takeover("s", "c");
	await tap(150);
	await until(() => events.length > 0, "download");
	assert.deepEqual(events.shift(), {
		kind: "download",
		name: "sample.txt",
		data: "c2FtcGxl",
	});
	await tap(210);
	await until(() => host.list("s").length === 2, "popup");
	assert.notEqual(host.state("s").activeId, p.id);
	assert.equal(host.list("other").length, 0);
	await host.humanClose("s", "c");
	assert.equal(host.state("s").activeId, p.id);
	console.log("PASS selection, upload, ownership, replay, download and popup");
} finally {
	await host.shutdown();
	app.close();
	await rm(dir, {
		recursive: true,
		force: true,
		maxRetries: 10,
		retryDelay: 200,
	});
}
