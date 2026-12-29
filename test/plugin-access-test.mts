import assert from "node:assert/strict";
import test from "node:test";
import { setup } from "./plugin-access-fixture.mts";

const owner = { actor: "ai", principal: "p", node: "host", workspace: "project", sessionId: "one" } as const;
const target = { ...owner, kind: "session" } as const;
const ctx = { ...owner, current: true, planning: false };
const allow = async () => undefined;

test("explicit authorization binds the exact actor, workspace, session, node, tool and connection", async t => {
	const { runtime, access, calls, enable } = await setup(t);
	assert.deepEqual(access.openSession(owner), []);
	assert.throws(() => access.grant(target, "clock", "set", []));
	assert.throws(() => access.grant({ ...target, node: "other" }, "clock", "set", ["data:write"]));
	const grant = () => access.grant(target, "clock", "set", ["data:write"]);
	grant();
	const [tool] = access.openSession(owner);
	for (const patch of [{ principal: "other" }, { workspace: "other" }, { sessionId: "two" }, { node: "other" }, { actor: "human" as const }]) {
		assert.deepEqual(access.openSession({ ...owner, ...patch }), []);
		await assert.rejects(access.bind(owner, tool, () => ({ ...ctx, ...patch }))({}, allow));
	}
	await assert.rejects(access.bind(owner, { ...tool, tool: "other" }, () => ctx)({}, allow));
	const run = access.bind(owner, tool, () => ctx);
	await assert.rejects(run({}, async () => "denied"), /denied/);
	assert.deepEqual(calls, []);
	assert.equal(await run({ value: 1 }, allow), "fixture-result");
	assert.deepEqual(calls, [{ tool: "set", input: { value: 1 }, actor: "ai", sessionId: "one", node: "host" }]);
	await runtime.disable("clock");
	await enable();
	assert.deepEqual(access.openSession(owner), []);
	grant();
	await assert.rejects(run({}, allow), /revoked/);
	assert.equal(calls.length, 1);
});

test("plan changes, revocation during approval and old queued actions cannot reach the service", async t => {
	const { access, calls } = await setup(t);
	const generation = access.grant(target, "clock", "set", ["data:write"]);
	const [tool] = access.openSession(owner);
	const state = { ...ctx };
	const run = access.bind(owner, tool, () => state);
	await assert.rejects(run({}, async () => { state.planning = true; return undefined; }), /unavailable/);
	await assert.rejects(run({}, allow), /unavailable/);
	state.planning = false;
	const gate = Promise.withResolvers<undefined>();
	const approval = run({}, () => gate.promise);
	const queued = gate.promise.then(() => run({}, allow));
	access.revoke(generation);
	access.grant(target, "clock", "set", ["data:write"]);
	gate.resolve(undefined);
	await assert.rejects(approval, /revoked/);
	await assert.rejects(queued, /revoked/);
	assert.deepEqual(calls, []);
});

test("revoke cancels in-flight response without repeating an unknown write", async t => {
	const { access, calls, pending } = await setup(t);
	const generation = access.grant(target, "clock", "set", ["data:write"]);
	const [tool] = access.openSession(owner);
	const request = access.bind(owner, tool, () => ctx)({ wait: true }, allow);
	await pending;
	access.revoke(generation);
	await assert.rejects(request);
	assert.equal(calls.length, 1);
});
