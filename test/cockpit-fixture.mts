// Real package, private installation, and ephemeral loopback service. No running Cockpit required.
import { once } from "node:events";
import { readFileSync } from "node:fs";
import type { TestContext } from "node:test";
import { gateway } from "../apps/cockpit-gateway/gateway.mts";
import { plugins } from "../server/plugins/runtime.mts";
import { localBundle } from "../server/plugins/local-bundle.mts";
import { fixture } from "./plugin-fixture.mts";

export async function connect(t: TestContext, port: number, file: string) {
	const store = fixture(t);
	const files = ["plugin.json", "ui/access.html"].map((name) => [
		name,
		readFileSync(new URL(`../apps/cockpit-gateway/aldera/${name}`, import.meta.url), "utf8"),
	]);
	const { source, bytes, pin } = localBundle("cockpit", Buffer.from(JSON.stringify(files)).toString("base64"));
	store.install(source, bytes, pin);
	for (const key of ["open", "list", "usage", "uninstall"] as const)
		t.mock.method(plugins.store, key, store[key].bind(store));
	const token = "fixture-cockpit-token";
	const service = gateway(port, file, token).listen(0, "127.0.0.1");
	await once(service, "listening");
	t.after(async () => {
		await plugins.disable("cockpit");
		service.close();
	});
	const address = service.address();
	if (!address || typeof address === "string") throw new Error();
	const origin = `http://127.0.0.1:${address.port}`;
	await plugins.connectExternal("cockpit", { transport: "http", origin }, token);
	return { store, origin, token };
}
