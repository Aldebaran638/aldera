// An explicitly approved managed release owns one child. External endpoints never enter this module.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { PluginStore } from "./store.mts";
import type { Endpoint } from "./channel.mts";

export function launchManaged(release: ReturnType<PluginStore["open"]>, managedReleases: ReadonlySet<string>, signal: AbortSignal, onExit: () => void) {
	// Node permissions limit accidents, not hostile code. Never spawn an unreviewed artifact.
	if (!managedReleases.has(release.sha256)) throw new Error("Untrusted managed release");
	const { manifest, versionDir, data } = release;
	const service = manifest.service;
	if (service.mode !== "managed" || !service.entry) throw new Error("Not a managed plugin");
	const args = ["--permission", `--allow-fs-read=${versionDir}`, `--allow-fs-read=${data}`];
	if (manifest.permissions.includes("data:write")) args.push(`--allow-fs-write=${data}`);
	args.push(path.join(versionDir, service.entry));
	const token = randomBytes(32).toString("hex");
	const run = fs.mkdtempSync(path.join(os.tmpdir(), "aldera-"));
	const socketPath = path.join(run, "service.sock");
	return new Promise<{ endpoint: Endpoint; token: string }>((resolve, reject) => {
		const child = spawn(process.execPath, args, { cwd: data, env: {}, stdio: ["pipe", "pipe", "ignore"] });
		const fail = () => reject(new Error("Managed plugin unavailable"));
		const stop = () => {
			child.stdin.end();
			if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
			setTimeout(() => {
				if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
			}, 1500).unref();
			fail();
		};
		signal.addEventListener("abort", stop, { once: true });
		const timer = setTimeout(stop, 3000);
		child.on("error", fail);
		child.stdin.on("error", fail);
		child.stdout.on("error", fail);
		child.once("close", () => {
			clearTimeout(timer);
			signal.removeEventListener("abort", stop);
			fs.rm(run, { force: true, recursive: true }, () => {});
			fail();
			onExit();
		});
		// Credentials travel only over the child's private pipe, never argv, environment or logs.
		child.stdin.write(`${JSON.stringify({ token, socketPath: service.transport === "socket" ? socketPath : undefined })}\n`);
		let line = "";
		const ready = (chunk: Buffer) => {
			if (line.length + chunk.length > 32) return stop();
			line += chunk.toString();
			if (!line.includes("\n")) return;
			clearTimeout(timer);
			child.stdout.off("data", ready);
			child.stdout.pause();
			if (service.transport === "socket" && line === "ready\n") resolve({ endpoint: { transport: "socket", socketPath }, token });
			else if (service.transport === "http" && /^[1-9]\d{0,4}\n$/.test(line) && Number(line) <= 65535) {
				resolve({ endpoint: { transport: "http", origin: `http://127.0.0.1:${Number(line)}` }, token });
			} else stop();
		};
		child.stdout.on("data", ready);
	});
}
