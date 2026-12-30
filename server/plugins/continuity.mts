// Private state for explicit cold-start restoration and worker handoff; never returned by plugin APIs.
import fs from "node:fs";
import path from "node:path";
import type { Endpoint } from "./channel.mts";
import type { TransferGrant } from "./access.mts";

export type PluginBinding =
	| { mode: "managed"; approvedSha256: string }
	| { mode: "external"; approvedSha256: string; endpoint: Endpoint; token: string };

export type PluginContinuity = {
	schema: 1;
	digest: string;
	install: { ino: number; birthtimeMs: number };
	binding: PluginBinding;
	pages: string[];
	grants: TransferGrant[];
};

type File = { schema: 1; plugins: Record<string, PluginContinuity> };
const file = ".remembered.json";
const handoffFile = ".handoff.json";

export function readRemembered(root: string): Record<string, PluginContinuity> {
	const target = path.join(root, file);
	if (!fs.lstatSync(target, { throwIfNoEntry: false })) return {};
	const value: unknown = JSON.parse(fs.readFileSync(target, "utf8"));
	if (!validFile(value)) throw new Error("Invalid remembered plugin state");
	return value.plugins;
}

export function writeRemembered(root: string, plugins: Record<string, PluginContinuity>) {
	fs.mkdirSync(root, { recursive: true, mode: 0o700 });
	const target = path.join(root, file);
	const temporary = `${target}.${process.pid}.tmp`;
	fs.writeFileSync(temporary, JSON.stringify({ schema: 1, plugins }), { mode: 0o600, flag: "wx" });
	try { fs.renameSync(temporary, target); }
	catch (error) { fs.rmSync(temporary, { force: true }); throw error; }
}

export function writeHandoff(root: string, plugins: Record<string, PluginContinuity>) {
	fs.mkdirSync(root, { recursive: true, mode: 0o700 });
	const target = path.join(root, handoffFile);
	const temporary = `${target}.${process.pid}.tmp`;
	fs.writeFileSync(temporary, JSON.stringify({ schema: 1, plugins }), { mode: 0o600, flag: "wx" });
	try { fs.renameSync(temporary, target); }
	catch (error) { fs.rmSync(temporary, { force: true }); throw error; }
}

export function readHandoff(root: string): Record<string, PluginContinuity> | undefined {
	const target = path.join(root, handoffFile);
	if (!fs.lstatSync(target, { throwIfNoEntry: false })) return;
	const value: unknown = JSON.parse(fs.readFileSync(target, "utf8"));
	if (!validFile(value)) throw new Error("Invalid plugin handoff");
	return value.plugins;
}

export function clearHandoff(root: string) {
	fs.rmSync(path.join(root, handoffFile), { force: true });
}

function validFile(value: unknown): value is File {
	if (!value || typeof value !== "object") return false;
	const record = value as Record<string, unknown>;
	return record.schema === 1 && !!record.plugins && typeof record.plugins === "object" &&
		Object.entries(record.plugins).every(([id, entry]) => /^[a-z][a-z0-9-]{0,47}$/.test(id) && validContinuity(entry));
}

function validContinuity(value: unknown): value is PluginContinuity {
	if (!value || typeof value !== "object") return false;
	const item = value as Record<string, unknown>;
	if (item.schema !== 1 || typeof item.digest !== "string" || !/^[a-f0-9]{64}$/.test(item.digest) ||
		!item.install || typeof item.install !== "object" || !validInstall(item.install) ||
		!Array.isArray(item.pages) || !item.pages.every(page => typeof page === "string") ||
		!Array.isArray(item.grants) || !item.grants.every(validGrant) || !validBinding(item.binding, item.digest)) return false;
	return true;
}

function validInstall(value: unknown) {
	const item = value as Record<string, unknown>;
	return typeof item.ino === "number" && Number.isFinite(item.ino) && typeof item.birthtimeMs === "number" && Number.isFinite(item.birthtimeMs);
}

function validBinding(value: unknown, digest: string): value is PluginBinding {
	if (!value || typeof value !== "object") return false;
	const binding = value as Record<string, unknown>;
	if (binding.approvedSha256 !== digest) return false;
	if (binding.mode === "managed") return true;
	if (binding.mode !== "external" || typeof binding.token !== "string" || !/^[a-zA-Z0-9._~-]{16,512}$/.test(binding.token)) return false;
	const endpoint = binding.endpoint;
	if (!endpoint || typeof endpoint !== "object") return false;
	const { transport, socketPath, origin } = endpoint as Record<string, unknown>;
	return (transport === "socket" && typeof socketPath === "string" && path.resolve(socketPath) === socketPath) ||
		(transport === "http" && typeof origin === "string" && !!origin);
}

function validGrant(value: unknown): value is TransferGrant {
	if (!value || typeof value !== "object") return false;
	const grant = value as Record<string, unknown>;
	const target = grant.target as Record<string, unknown> | undefined;
	if (!target || !(target.kind === "new-sessions" || (target.kind === "session" && typeof target.sessionId === "string"))) return false;
	return typeof grant.plugin === "string" && typeof grant.tool === "string" &&
		typeof grant.generation === "string" && Array.isArray(grant.permissions) && grant.permissions.every(item => typeof item === "string") &&
		Array.isArray(grant.sessions) && grant.sessions.every(item => typeof item === "string") &&
		typeof target.principal === "string" && typeof target.workspace === "string" && typeof target.node === "string" &&
		(target.actor === "ai" || target.actor === "human");
}
