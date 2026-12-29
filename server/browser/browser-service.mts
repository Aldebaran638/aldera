// Switches server browser operations between the gateway plugin service and the legacy local host.
import { localBrowserHost } from "./browser.mts";
import { GatewayBrowserHost } from "./gateway-host.mts";
import type { BrowserHost } from "./browser.mts";
import { plugins } from "../plugins/runtime.mts";

const remote = new GatewayBrowserHost(() => plugins.connection("browser"));
export type BrowserBackend = BrowserHost | GatewayBrowserHost;
const backend = (): BrowserBackend | undefined => (plugins.connection("browser") ? remote : undefined);

export const browserHost = {
	get onTransfer() { return localBrowserHost.onTransfer; },
	set onTransfer(callback) { localBrowserHost.onTransfer = callback; remote.onTransfer = callback; },
	setEmitter(sessionId: string, emit?: Parameters<BrowserHost["setEmitter"]>[1]) {
		localBrowserHost.setEmitter(sessionId, emit);
		remote.setEmitter(sessionId, emit);
	},
	state(sessionId: string) { return backend()?.state(sessionId) ?? localBrowserHost.state(sessionId); },
	restore(sessionId: string) { return backend()?.restore(sessionId) ?? localBrowserHost.restore(sessionId); },
	takeover(sessionId: string, clientId: string) { const b = backend(); return b ? b.takeover(sessionId, clientId) : Promise.resolve(localBrowserHost.takeover(sessionId, clientId)); },
	release(sessionId: string, clientId: string) { const b = backend(); return b ? b.release(sessionId, clientId) : Promise.resolve(localBrowserHost.release(sessionId, clientId)); },
	humanOpen(sessionId: string, clientId: string, url: string) { const b = backend(); return b ? b.humanOpen(sessionId, clientId, url) : Promise.resolve(localBrowserHost.humanOpen(sessionId, clientId, url)); },
	humanNavigate(sessionId: string, clientId: string, url: string, pageId?: string) { const b = backend(); return b ? b.humanNavigate(sessionId, clientId, url, pageId) : Promise.resolve(localBrowserHost.humanNavigate(sessionId, clientId, url, pageId)); },
	humanClose(sessionId: string, clientId: string, pageId?: string) { const b = backend(); return b ? b.humanClose(sessionId, clientId, pageId) : Promise.resolve(localBrowserHost.humanClose(sessionId, clientId, pageId)); },
	humanCopy(sessionId: string, clientId: string, pageId?: string) { const b = backend(); return b ? b.humanCopy(sessionId, clientId, pageId) : Promise.resolve(localBrowserHost.humanCopy(sessionId, clientId, pageId)); },
	humanReload(sessionId: string, clientId: string, pageId?: string) { const b = backend(); return b ? b.humanReload(sessionId, clientId, pageId) : Promise.resolve(localBrowserHost.humanReload(sessionId, clientId, pageId)); },
	humanHistory(sessionId: string, clientId: string, direction: "back" | "forward", pageId?: string) { const b = backend(); return b ? b.humanHistory(sessionId, clientId, direction, pageId) : Promise.resolve(localBrowserHost.humanHistory(sessionId, clientId, direction, pageId)); },
	humanInput(sessionId: string, clientId: string, input: Parameters<BrowserHost["humanInput"]>[2]) { const b = backend(); return b ? b.humanInput(sessionId, clientId, input) : Promise.resolve(localBrowserHost.humanInput(sessionId, clientId, input)); },
	frame(sessionId: string) { const b = backend(); return b ? b.frame(sessionId) : Promise.resolve(localBrowserHost.frame(sessionId)); },
	fields(sessionId: string, clientId: string, pageId: string) { const b = backend(); return b ? b.fields(sessionId, clientId, pageId) : Promise.resolve(localBrowserHost.fields(sessionId, clientId, pageId)); },
	upload(sessionId: string, clientId: string, id: string, ticket: string, name: string, data: string) { const b = backend(); return b ? b.upload(sessionId, clientId, id, ticket, name, data) : Promise.resolve(localBrowserHost.upload(sessionId, clientId, id, ticket, name, data)); },
	disconnect(clientId: string) { remote.disconnect(clientId); localBrowserHost.disconnect(clientId); },
	activateSync(sessionId: string, pageId: string, clientId?: string) {
		const b = backend();
		if (b) return b.activateSync(sessionId, pageId, clientId);
		const result = localBrowserHost.activateSync(sessionId, pageId, clientId);
		return Promise.resolve(result);
	},
	open(sessionId: string, url: string, pageId?: string) { const b = backend(); return b ? b.open(sessionId, url, pageId) : Promise.resolve(localBrowserHost.open(sessionId, url, pageId)); },
	snapshot(...args: Parameters<BrowserHost["snapshot"]>) { const b = backend(); return b ? b.snapshot(...args) : localBrowserHost.snapshot(...args); },
	screenshot(...args: Parameters<BrowserHost["screenshot"]>) { const b = backend(); return b ? b.screenshot(...args) : localBrowserHost.screenshot(...args); },
	click(...args: Parameters<BrowserHost["click"]>) { const b = backend(); return b ? b.click(...args) : localBrowserHost.click(...args); },
	fill(...args: Parameters<BrowserHost["fill"]>) { const b = backend(); return b ? b.fill(...args) : localBrowserHost.fill(...args); },
	press(...args: Parameters<BrowserHost["press"]>) { const b = backend(); return b ? b.press(...args) : localBrowserHost.press(...args); },
	scroll(...args: Parameters<BrowserHost["scroll"]>) { const b = backend(); return b ? b.scroll(...args) : localBrowserHost.scroll(...args); },
	waitFor(...args: Parameters<BrowserHost["waitFor"]>) { const b = backend(); return b ? b.waitFor(...args) : localBrowserHost.waitFor(...args); },
	list(sessionId: string) { const b = backend(); return b ? b.list(sessionId) : Promise.resolve(localBrowserHost.list(sessionId)); },
	close(sessionId: string, pageId?: string) { const b = backend(); return b ? b.close(sessionId, pageId) : Promise.resolve(localBrowserHost.close(sessionId, pageId)); },
};
