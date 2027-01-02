// One authenticated, bounded transport per enabled plugin. No automatic replay or redirects.
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import WebSocket from "ws";
import type { PluginManifest } from "./manifest.mts";

export type Endpoint = { transport: "socket"; socketPath: string } | { transport: "http"; origin: string };
const limit = 256 * 1024;

export class PluginChannel {
	#endpoint: Endpoint;
	#token: string;
	#service: PluginManifest["service"];
	#timeout: number;
	#pending = new Set<http.ClientRequest>();
	#stream?: WebSocket;
	#closed = false;
	#failures = 0;
	#retryAt = 0;
	#window = 0;
	#calls = 0;

	constructor(service: PluginManifest["service"], endpoint: Endpoint, token: string, timeout = 3000) {
		if (endpoint.transport !== service.transport || !/^[a-zA-Z0-9._~-]{16,512}$/.test(token)) throw new Error("Invalid plugin binding");
		if (endpoint.transport === "http") {
			const url = new URL(endpoint.origin);
			if (url.origin !== endpoint.origin || !(url.protocol === "https:" || (url.protocol === "http:" && url.hostname === "127.0.0.1"))) {
				throw new Error("Expected HTTPS or loopback origin");
			}
		} else {
			const socket = endpoint.socketPath;
			const dir = fs.lstatSync(path.dirname(socket));
			if (!/^\/[a-zA-Z0-9._/-]+$/.test(socket) || path.resolve(socket) !== socket || !dir.isDirectory() || dir.uid !== process.getuid?.() || (dir.mode & 0o077)) {
				throw new Error("Expected private socket directory");
			}
		}
		this.#service = { ...service };
		this.#endpoint = { ...endpoint };
		this.#token = token;
		this.#timeout = timeout;
	}

	async health() {
		return this.#request(this.#service.health);
	}

	activity() {
		return this.#stream?.readyState === WebSocket.OPEN && !this.#closed ? [{ kind: "stream" as const, label: "实时连接" }] : [];
	}

	async invoke(payload: string, signal?: AbortSignal) {
		if (Buffer.byteLength(payload) > limit) throw new Error("Plugin request too large");
		return this.#request("/invoke", payload, signal);
	}

	// Public documents can exceed the 256 KiB generic tool envelope before keyword selection.
	async invokeWeb(payload: string, signal: AbortSignal) {
		if (Buffer.byteLength(payload) > limit) throw new Error("Plugin request too large");
		return this.#request("/invoke", payload, signal, 18000, 2 * 1024 * 1024);
	}

	// Browser waits can run for 30s; JPEG responses need a larger, still bounded envelope.
	async invokeBrowser(payload: string, signal: AbortSignal) {
		if (Buffer.byteLength(payload) > limit) throw new Error("Plugin request too large");
		return this.#request("/invoke", payload, signal, 45000, 8 * 1024 * 1024);
	}

	// Base64 console assets exceed the ordinary tool limit. Keep quota requests small and short.
	async invokeCockpit(payload: string) {
		if (Buffer.byteLength(payload) > 4 * 1024 * 1024) throw new Error('Plugin request too large');
		return this.#request('/invoke', payload, undefined, 58000, 12 * 1024 * 1024);
	}

	#allow() {
		const now = Date.now();
		if (this.#closed) throw new Error("Plugin disconnected");
		if (now < this.#retryAt) throw new Error("Plugin cooling down");
		if (now - this.#window >= 1000) { this.#window = now; this.#calls = 0; }
		if (this.#pending.size >= 4 || ++this.#calls > 20) throw new Error("Plugin busy");
		if (this.#endpoint.transport === "socket") {
			const stat = fs.lstatSync(this.#endpoint.socketPath, { throwIfNoEntry: false });
			if (!stat?.isSocket() || stat.uid !== process.getuid?.()) throw new Error("Plugin socket unavailable");
		}
	}

	#failed() {
		if (++this.#failures >= 3) this.#retryAt = Date.now() + 10000;
	}

	async #request(route: string, body?: string, signal?: AbortSignal, timeout = this.#timeout, responseLimit = limit): Promise<string> {
		signal?.throwIfAborted();
		this.#allow();
		const endpoint = this.#endpoint;
		const url = new URL(route, endpoint.transport === "http" ? endpoint.origin : "http://localhost");
		const client = url.protocol === "https:" ? https : http;
		return new Promise((resolve, reject) => {
			const req = client.request(url, {
				method: body === undefined ? "GET" : "POST", agent: false, signal,
				socketPath: endpoint.transport === "socket" ? endpoint.socketPath : undefined,
				headers: { Authorization: `Bearer ${this.#token}`, "Content-Type": "application/json" },
			});
			this.#pending.add(req);
			const timer = setTimeout(() => finish("Plugin timeout"), timeout);
			const finish = (error?: string, result = "") => {
				if (!this.#pending.delete(req)) return;
				clearTimeout(timer);
				if (error || this.#closed) {
					this.#failed();
					req.destroy();
					reject(new Error(error ?? "Plugin disconnected"));
				} else {
					this.#failures = 0;
					resolve(result);
				}
			};
			req.on("error", () => finish("Plugin unavailable"));
			req.on("close", () => finish("Plugin disconnected"));
			req.on("response", res => {
				res.on("error", () => finish("Plugin response interrupted"));
				if (res.statusCode !== 200) return finish("Plugin request rejected");
				let size = 0;
				const chunks: Buffer[] = [];
				res.on("data", (chunk: Buffer) => {
					size += chunk.length;
					if (size > responseLimit) return finish("Plugin response too large");
					chunks.push(chunk);
				});
				res.on("end", () => finish(undefined, Buffer.concat(chunks).toString()));
			});
			req.end(body);
		});
	}

	async subscribe(receive: (event: string) => void) {
		this.#allow();
		if (!this.#service.realtime || this.#stream) throw new Error("Plugin stream unavailable");
		const endpoint = this.#endpoint;
		const base = endpoint.transport === "socket" ? `ws+unix://${endpoint.socketPath}:` : endpoint.origin.replace(/^http/, "ws");
		const ws = new WebSocket(`${base}/events`, {
			headers: { Authorization: `Bearer ${this.#token}` }, handshakeTimeout: this.#timeout,
			maxPayload: limit, perMessageDeflate: false, followRedirects: false,
		});
		this.#stream = ws;
		return new Promise<void>((resolve, reject) => {
			const deadline = setTimeout(() => ws.terminate(), this.#timeout);
			let since = Date.now();
			let count = 0;
			ws.on("open", () => { clearTimeout(deadline); resolve(); });
			ws.on("error", () => reject(new Error("Plugin stream failed")));
			ws.on("close", () => {
				clearTimeout(deadline);
				this.#stream = undefined;
				if (!this.#closed) this.#failed();
				reject(new Error("Plugin stream closed"));
			});
			ws.on("message", (data, binary) => {
				if (this.#closed || ws.readyState !== WebSocket.OPEN) return;
				if (Date.now() - since >= 1000) { since = Date.now(); count = 0; }
				if (binary || ++count > 100) return ws.terminate();
				try { receive(data.toString()); } catch { ws.terminate(); }
			});
		});
	}

	close() {
		this.#closed = true;
		this.#stream?.terminate();
		for (const request of this.#pending) request.destroy();
		this.#token = "";
	}
}
