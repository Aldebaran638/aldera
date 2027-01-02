// Exercise the real SDK dispatch, signed bundles, session permissions and provider selection together.
import assert from "node:assert/strict";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { createToolUse, type AgentSession } from "../server/agent/pi.mts";
import { pluginActions } from "../server/agent/plugin-actions.mts";
import { catalog, catalogBundle } from "../server/plugins/official-catalog.mts";
import { PluginRuntime } from "../server/plugins/runtime.mts";
import { requireCompatible } from "../server/plugins/official-update.mts";
import { localPackage } from "../server/plugins/local-catalog.mts";
import { fixture, release } from "./plugin-fixture.mts";

function bundle(id: string) {
	return catalogBundle(id, catalog().find((entry) => entry.id === id)?.sha256);
}

async function endpoint(t: TestContext, invoke: (tool: string, input: Record<string, string>) => unknown) {
	const server = http.createServer(async (req, res) => {
		if (req.url === "/healthz") return res.end(JSON.stringify(invoke("health", {})));
		let data = "";
		for await (const chunk of req) data += chunk;
		const { tool, input } = JSON.parse(data);
		res.end(JSON.stringify(invoke(tool, input)));
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	t.after(() => {
		server.closeAllConnections();
		server.close();
	});
	const address = server.address();
	assert.ok(address && typeof address !== "string");
	return { transport: "http" as const, origin: `http://127.0.0.1:${address.port}` };
}

function plugins(runtime: PluginRuntime, history: unknown[] = [], denied?: string) {
	const session = {
		sessionId: "web-session",
		sessionManager: { getEntries: () => history, getCwd: () => "/fixture", appendCustomEntry() {} },
	} as unknown as AgentSession;
	return pluginActions(session, {
		principal: "fixture",
		terminals: new Map(),
		access: runtime.access,
		current: () => true,
		planning: () => false,
		approve: async (action) => (action === denied ? "denied" : undefined),
	});
}

function chat(...args: Parameters<typeof plugins>) {
	return plugins(...args).actions;
}

test("web tools keep arguments, permissions, cost boundaries, rankings and structured failures", async (t) => {
	const runtime = new PluginRuntime(fixture(t));
	const calls: string[] = [];
	let empty = false;
	const service = await endpoint(t, (tool, input) => {
		if (tool === "health") return { ok: true };
		calls.push(tool);
		if (tool === "browser.open") return { pageId: "p1", url: input.url };
		if (tool === "browser.read") return { tabId: "p1", content: "Rendered", url: "https://example.org/app" };
		if (tool === "free-web-fetch" && input.url.endsWith("/app"))
			return { status: 503, body: { code: "empty_content" } };
		if (tool === "free-web-fetch" && input.url.endsWith("/blocked"))
			return { status: 400, body: { code: "blocked_url" } };
		if (tool === "free-web-fetch")
			return { status: 200, body: { markdown: `${input.url} ${"word ".repeat(1500)}last line` } };
		if (tool === "free-web-search")
			return {
				status: 429,
				body: { code: "rate_limited", retryable: true, retryAfterSeconds: 45, error: "sensitive" },
			};
		return {
			status: 200,
			body: {
				results: empty
					? []
					: [
							{ url: "https://example.org/", title: "MDN" },
							{ url: "https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API", title: input.query },
							{ url: "https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API?utm_source=copy", title: "duplicate" },
						],
			},
		};
	});
	const ids = ["search", "browser", "searxng"];
	t.after(async () => {
		for (const id of ids) await runtime.disable(id);
	});
	assert.equal(chat(runtime).size, 0);
	for (const id of ids) {
		const { pin, bytes } = bundle(id);
		runtime.install(pin.source, bytes, pin);
		await runtime.connectExternal(id, service, "fixture-token-12345678");
	}
	assert.equal(chat(runtime).size, 0);
	for (const id of ["search", "searxng"]) runtime.grantTool(id, "web-search", ["network:request"]);
	runtime.grantTool("search", "web-fetch", ["network:request"]);
	runtime.grantTool("browser", "read", ["network:request"]);
	runtime.grantTool("browser", "open", ["network:request"]);
	const legacy = plugins(runtime, [{ type: "message" }]);
	const actions = new Map(legacy.actions);
	const sdk = createToolUse(actions);
	const original = sdk.description;
	const update = legacy.refresh(actions, []);
	assert.ok(update);
	assert.deepEqual([...actions.keys()].sort(), ["browser.open", "browser.read", "web_fetch", "web_search"]);
	for (const name of actions.keys()) assert.ok(update.content.includes(`+ ${name}:`));
	assert.equal(legacy.refresh(actions, [{ role: "custom", content: update.content }]), undefined);
	assert.deepEqual(legacy.refresh(actions, []), update);
	assert.equal(sdk.description, original);
	const call = async (action: string, input: Record<string, unknown>, signal?: AbortSignal) => {
		// SDK's generic action dispatcher does not consume extension callbacks or the tool context.
		const answer = await sdk.execute(
			"call",
			{ action, input },
			signal,
			undefined,
			{} as Parameters<typeof sdk.execute>[4],
		);
		const block = answer.content[0];
		assert.equal(block.type, "text");
		return block.text;
	};
	for (const signal of [undefined, new AbortController().signal]) {
		const result = await call("web_search", { query: "MDN official" }, signal);
		assert.match(result, /MDN official/);
		assert.doesNotMatch(result, /duplicate/);
		assert.ok(result.indexOf("developer.mozilla.org") < result.indexOf("example.org"));
		const article = await call("web_fetch", { url: "https://example.org/article" }, signal);
		assert.match(article, /article word/);
		assert.match(article, /offset=\d+/);
	}
	assert.deepEqual(calls, ["web-search", "free-web-fetch", "web-search", "free-web-fetch"]);
	assert.match(await call("web_fetch", { url: "https://example.org/article", offset: 4800 }), /last line/);
	assert.match(await call("browser.read", {}), /Rendered/);
	const fallbackStart = calls.length;
	assert.match(await call("web_fetch", { url: "https://example.org/app" }), /empty_content/);
	assert.match(await call("web_fetch", { url: "https://example.org/blocked", browserFallback: true }), /blocked_url/);
	assert.match(await call("web_fetch", { url: "https://example.org/app", browserFallback: true }), /Rendered/);
	assert.deepEqual(calls.slice(fallbackStart), [
		"free-web-fetch",
		"free-web-fetch",
		"free-web-fetch",
		"browser.open",
		"browser.read",
	]);
	const before = calls.length;
	await assert.rejects(call("web_search", { query: "test" }, AbortSignal.abort()));
	await chat(runtime, [], "plugin.searxng.web-search").get("web_search")!.execute({ query: "test" });
	assert.equal(calls.length, before);
	empty = true;
	const limited = await call("web_search", { query: "test" });
	assert.match(limited, /rate_limited.*retryable=是.*retryAfter=45/);
	assert.doesNotMatch(limited, /sensitive/);
	assert.deepEqual(calls.slice(-2), ["web-search", "free-web-search"]);
	await runtime.uninstall("searxng");
	const count = calls.length;
	await call("web_search", { query: "test" });
	assert.equal(calls.length, count);
	await chat(runtime).get("web_search")!.execute({ query: "test" });
	assert.equal(calls.at(-1), "free-web-search");
	const again = bundle("searxng");
	runtime.install(again.pin.source, again.bytes, again.pin);
	await runtime.connectExternal("searxng", service, "fixture-token-12345678");
	assert.deepEqual(runtime.access.grantedTools("searxng"), []);
	const installed = runtime.store.open("searxng").manifest;
	assert.throws(
		() => requireCompatible(installed, { ...installed, permissions: [...installed.permissions, "data:write"] }),
		/manual review/,
	);
	assert.throws(
		() =>
			requireCompatible(installed, {
				...installed,
				tools: installed.tools.map((item) => ({ ...item, effect: "write" })),
			}),
		/manual review/,
	);
	assert.equal(localPackage("searxng").pin.sha256, again.pin.sha256);
	for (const id of ids) await runtime.uninstall(id);
	assert.equal(chat(runtime).size, 0);
});

test("official updates require a compatible healthy service and preserve the original grants; rollback stays pinned", async (t) => {
	const store = fixture(t);
	const runtime = new PluginRuntime(store);
	let version = "1.0.0";
	const service = await endpoint(t, () => ({ ok: true, pluginVersion: version }));
	const bytes = fs.readFileSync(path.join(import.meta.dirname, "../catalog/plugins/search-1.0.0.json"));
	const old = release(JSON.parse(JSON.parse(bytes.toString())[0][1]));
	old.pin.source = "search-1.0.0.json";
	runtime.install(old.pin.source, old.bytes, old.pin);
	await runtime.connectExternal("search", service, "test-token-12345678", { remember: true });
	runtime.grantTool("search", "web-fetch", ["network:request"]);
	await runtime.refreshOfficial("search");
	assert.equal(store.open("search").manifest.version, "1.0.0");
	version = "1.1.0";
	await runtime.refreshOfficial("search");
	const fresh = store.open("search");
	assert.equal(fresh.sha256, bundle("search").pin.sha256);
	assert.ok(runtime.isRemembered("search"));
	assert.deepEqual(runtime.access.grantedTools("search"), ["web-fetch"]);
	await runtime.disable("search");
	await runtime.changeRelease(store.previous("search"), fresh.sha256, []);
	await runtime.connectExternal("search", service, "test-token-12345678");
	await runtime.refreshOfficial("search");
	assert.equal(store.open("search").manifest.version, "1.0.0");
	await runtime.disable("search");
});
