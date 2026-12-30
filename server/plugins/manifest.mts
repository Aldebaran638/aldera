// Declarative plugin protocol. Parsing never connects, executes code or assigns permissions.
import { type Static, Type } from "typebox";
import { Value } from "typebox/value";

const strict = { additionalProperties: false };
const id = Type.String({ pattern: "^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$", maxLength: 48 });
const version = Type.String({ pattern: "^(?:0|[1-9][0-9]{0,8})(?:\\.(?:0|[1-9][0-9]{0,8})){2}$" });
const label = Type.String({ minLength: 1, maxLength: 80, pattern: "^[^\\x00-\\x1f\\x7f<>\\u202a-\\u202e\\u2066-\\u2069]+$" });
const revision = Type.Integer({ minimum: 1, maximum: 65535 });
const permission = Type.Union([
	Type.Literal("workspace:read"), Type.Literal("workspace:write"), Type.Literal("network:request"),
	Type.Literal("process:pty"), Type.Literal("cockpit:manage"), Type.Literal("quota:read"), Type.Literal("data:write"), Type.Literal("node:manage"),
]);
const permissions = Type.Array(permission, { uniqueItems: true, maxItems: 6 });
const service = Type.Object({
	kind: Type.Union([Type.Literal("service"), Type.Literal("node-agent")]),
	mode: Type.Union([Type.Literal("managed"), Type.Literal("external")]),
	transport: Type.Union([Type.Literal("socket"), Type.Literal("http")]),
	realtime: Type.Boolean(),
	credentialRef: id,
	health: Type.String({ pattern: "^/[a-z0-9_-]+(?:/[a-z0-9_-]+)*$", maxLength: 128 }),
	runtime: Type.Union([Type.Literal("node22"), Type.Literal("remote")]),
	entry: Type.Optional(Type.String({ maxLength: 160, pattern: "^service/[a-z0-9_-]+\\.mjs$" })),
}, strict);
const manifest = Type.Object({
	id, publisher: id, name: label, version,
	protocol: Type.Object({ min: revision, max: revision }, strict),
	dependencies: Type.Array(Type.Object({ id, publisher: id, version }, strict), { maxItems: 32 }),
	service,
	data: Type.Object({ version: revision }, strict),
	entries: Type.Array(Type.Object({
		id, title: label,
		slot: Type.Union([Type.Literal("apps"), Type.Literal("composer"), Type.Literal("plus"), Type.Literal("sidebar"),
			Type.Literal("session"), Type.Literal("message"), Type.Literal("settings"), Type.Literal("card"),
			Type.Literal("inbox"), Type.Literal("notification")]),
		page: Type.String({ maxLength: 160, pattern: "^ui/[a-z0-9_-]+\\.html$" }),
		bridge: Type.Optional(Type.Literal("browser-session")),
		permissions,
	}, strict), { maxItems: 32 }),
	tools: Type.Array(Type.Object({
		id, description: label, permissions,
		effect: Type.Union([Type.Literal("read"), Type.Literal("write")]),
	}, strict), { maxItems: 64 }),
	permissions,
}, strict);

export type PluginManifest = Static<typeof manifest>;

export function parseManifest(input: unknown): PluginManifest {
	if (!Value.Check(manifest, input)) throw new Error("Invalid plugin.json fields");
	if (input.protocol.min > 1 || input.protocol.max < 1) throw new Error("Incompatible plugin protocol");
	const { service, dependencies, entries, tools, permissions } = input;
	if (service.mode === "managed" ? service.runtime !== "node22" || !service.entry : service.runtime !== "remote" || service.entry !== undefined) {
		throw new Error("Invalid service runtime or entry");
	}
	if (service.kind !== "node-agent" && permissions.includes("node:manage")) throw new Error("Node permission requires node-agent");
	if (!entries.length && !tools.length) throw new Error("No plugin capabilities");
	for (const group of [dependencies, entries, tools]) {
		if (new Set(group.map(item => item.id)).size !== group.length) throw new Error("Duplicate plugin declaration");
	}
	for (const action of [...entries, ...tools]) {
		if (action.permissions.some(p => !permissions.includes(p))) throw new Error("Undeclared plugin permission");
	}
	for (const tool of tools) {
		if (tool.effect === "read" && tool.permissions.some(p => !["workspace:read", "network:request"].includes(p))) {
			throw new Error("Write permission on read tool");
		}
	}
	if ([input.name, ...entries.map(e => e.title), ...tools.map(t => t.description)].some(text => text.trim() !== text)) {
		throw new Error("Invalid display text");
	}
	return input;
}
