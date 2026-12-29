// Safe offline copy/backup/rollback for the legacy browser profile into the gateway profile.
import { constants, existsSync, lstatSync, mkdirSync, openSync, closeSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, writeFileSync, cpSync } from "node:fs";
import { randomBytes } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const RUNTIME_FILES = new Set(["SingletonLock", "SingletonSocket", "SingletonCookie", "DevToolsActivePort"]);

export async function profileInUse(dir) {
	if (!existsSync(dir)) return false;
	const lock = path.join(dir, "SingletonLock");
	try {
		if (lstatSync(lock).isSymbolicLink()) {
			const target = readlinkSync(lock);
			const m = /^(.*)-(\d+)$/.exec(target);
			if (m && m[1] === os.hostname()) {
				try { process.kill(Number(m[2]), 0); return true; } catch { /* stale lock */ }
			}
		}
	} catch { /* no lock symlink */ }
	try {
		const file = path.join(dir, "DevToolsActivePort");
		if (existsSync(file)) {
			const port = Number(readFileSync(file, "utf8").split("\n")[0]?.trim());
			if (Number.isInteger(port) && port > 0) {
				const res = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(500) });
				if (res.ok) return true;
			}
		}
	} catch { /* stale port file */ }
	return false;
}

function copyProfile(source, destination) {
	const stats = statSync(source);
	if (!stats.isDirectory()) throw new Error(`资料目录无效：${source}`);
	mkdirSync(destination, { recursive: true, mode: 0o700 });
	for (const name of readdirSync(source)) {
		if (name.startsWith("Singleton") || name === "DevToolsActivePort") continue;
		cpSync(path.join(source, name), path.join(destination, name), { recursive: true, force: false, preserveTimestamps: true, errorOnExist: true });
	}
	let files = 0;
	let bytes = 0;
	const walk = (dir) => {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			const full = path.join(dir, entry.name);
			if (entry.isDirectory()) walk(full);
			else if (entry.isFile()) { files++; bytes += statSync(full).size; }
		}
	};
	walk(destination);
	return { files, bytes };
}

async function withMigrationLock(backupRoot, fn) {
	mkdirSync(backupRoot, { recursive: true, mode: 0o700 });
	const lock = path.join(backupRoot, ".migration.lock");
	let fd;
	try { fd = openSync(lock, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600); }
	catch { throw new Error("已有迁移操作正在进行，拒绝并行复制资料"); }
	try { writeFileSync(fd, `${process.pid}\n`); return await fn(); }
	finally { try { closeSync(fd); } catch { /* ignore */ } try { rmSync(lock, { force: true }); } catch { /* ignore */ } }
}

async function assertUnused(dirs) {
	for (const dir of dirs) {
		if (await profileInUse(dir)) throw new Error(`浏览器资料正在被进程使用，先关闭对应浏览器：${dir}`);
	}
}

export async function backupProfile({ source, backupRoot }) {
	const src = path.resolve(source);
	if (!existsSync(src)) throw new Error(`资料目录不存在：${src}`);
	return withMigrationLock(path.resolve(backupRoot), async () => {
		await assertUnused([src]);
		const id = `${new Date().toISOString().replace(/[:.]/g, "-")}-${randomBytes(3).toString("hex")}`;
		const backup = path.join(path.resolve(backupRoot), `backup-${id}`);
		const stats = copyProfile(src, backup);
		return { id, source: src, backup, ...stats };
	});
}

export async function migrateBrowserProfile({ source, target, backupRoot }) {
	const src = path.resolve(source);
	const dst = path.resolve(target);
	const root = path.resolve(backupRoot);
	if (src === dst) throw new Error("源资料目录与目标目录不能相同");
	if (!existsSync(src)) throw new Error(`资料目录不存在：${src}`);
	return withMigrationLock(root, async () => {
		await assertUnused([src, dst]);
		if (existsSync(dst)) {
			if (!lstatSync(dst).isDirectory() || readdirSync(dst).length > 0) throw new Error(`目标资料目录非空或不是目录：${dst}`);
		}
		mkdirSync(root, { recursive: true, mode: 0o700 });
		const id = `${new Date().toISOString().replace(/[:.]/g, "-")}-${randomBytes(3).toString("hex")}`;
		const backup = path.join(root, `backup-${id}`);
		const backupStats = copyProfile(src, backup);
		mkdirSync(path.dirname(dst), { recursive: true, mode: 0o700 });
		const stage = `${dst}.migrate-${id}`;
		try {
			const stats = copyProfile(src, stage);
			if (existsSync(dst)) rmSync(dst, { recursive: true, force: true });
			renameSync(stage, dst);
			const recordPath = path.join(root, `migration-${id}.json`);
			const record = { id, source: src, target: dst, backup, ...stats, backedUp: backupStats, at: new Date().toISOString() };
			writeFileSync(recordPath, JSON.stringify(record, null, 2), { mode: 0o600 });
			return { ...record, recordPath };
		} catch (error) {
			try { rmSync(stage, { recursive: true, force: true }); } catch { /* ignore */ }
			throw error;
		}
	});
}

export async function rollbackBrowserProfile({ recordPath }) {
	const record = JSON.parse(readFileSync(path.resolve(recordPath), "utf8"));
	const source = path.resolve(record.source);
	const target = path.resolve(record.target);
	if (!existsSync(source) || !statSync(source).isDirectory()) throw new Error(`旧资料目录不存在或已损坏：${source}`);
	await assertUnused([source, target]);
	let retired;
	if (existsSync(target)) {
		retired = `${target}.rolledback-${record.id}`;
		renameSync(target, retired);
	}
	return { source, backup: record.backup, retired: retired ?? null };
}

async function main() {
	const [command, ...args] = process.argv.slice(2);
	const opt = (name) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
	if (command === "inspect") {
		const result = { profile: path.resolve(opt("profile") ?? ""), inUse: await profileInUse(path.resolve(opt("profile") ?? "")) };
		console.log(JSON.stringify(result, null, 2));
		return;
	}
	if (command === "backup") {
		console.log(JSON.stringify(await backupProfile({ source: opt("source"), backupRoot: opt("backup") }), null, 2));
		return;
	}
	if (command === "migrate") {
		console.log(JSON.stringify(await migrateBrowserProfile({ source: opt("source"), target: opt("target"), backupRoot: opt("backup") }), null, 2));
		return;
	}
	if (command === "rollback") {
		console.log(JSON.stringify(await rollbackBrowserProfile({ recordPath: opt("record") }), null, 2));
		return;
	}
	console.error("用法：inspect --profile DIR | backup --source DIR --backup DIR | migrate --source DIR --target DIR --backup DIR | rollback --record FILE");
	process.exitCode = 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
