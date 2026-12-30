// A private candidate with the production handoff listener and no model or public listener.
import assert from "node:assert/strict";
import { TerminalLink, owners } from "../../server/agent/terminal-link.mts";
import { PluginRuntime } from "../../server/plugins/runtime.mts";
import { PluginStore } from "../../server/plugins/store.mts";
import { Handoff } from "../../server/sessions/handoff.mts";

const runtime = new PluginRuntime(new PluginStore(process.argv[2]));
const handoff = new Handoff();
let link: TerminalLink;
let sessionId: string;
handoff.listen({
	pluginRuntime: runtime, probe: async () => {}, blockers: () => undefined, notify() {}, queue: () => undefined,
	async restore() { throw new Error("Unexpected model checkpoint"); },
	async restoreTerminals() {
		assert.ok(handoff.frozen);
		const [owner] = await owners(runtime.access);
		sessionId = owner.sessionId;
		const node = runtime.access.terminalNode(sessionId);
		assert.ok(node?.panel);
		assert.equal(runtime.access.pluginGrants("terminal")[0].generation, process.argv[3]);
		assert.deepEqual(runtime.access.pluginGrants("terminal")[0].sessions, [sessionId]);
		link = new TerminalLink(node, { sessionId, sessionFile: owner.file, sessionManager: {
			getCwd: () => owner.cwd, getLeafId: () => null, getBranch: () => [],
		} }, () => {});
		await link.attach();
		assert.equal(link.list(sessionId)[0].command?.id, process.argv[4]);
	},
	activated() {
		const ids = link.completions(sessionId).map(item => item.id);
		link.markReported(ids);
		process.send?.({ ids });
	},
});
process.send?.("ready");
