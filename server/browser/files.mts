// Browser downloads never accept a client-supplied path; uploads use one chooser ticket per page.
import fs from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";

const limit = 8 * 1024 * 1024;
type Owner = { id: string; sessionId: string };
type Pending = { page: Owner; client: string; name: string };
export type Transfer =
	| { kind: "choose"; ticket: string }
	| { kind: "download"; name: string; data: string }
	| { kind: "error"; message: string };
function filename(value: string) {
	return (
		path
			.basename(value)
			.replace(/[\x00-\x1f\\/:*?"<>|]/g, "_")
			.replace(/^\.+/, "")
			.slice(0, 72) || "file"
	);
}
export class BrowserFiles {
	private directory?: string;
	private pending = new Map<string, Pending>();
	private inputs = new Map<
		string,
		{ ticket: string; client: string; node: number }
	>();
	private owner: (page: Owner) => string | undefined;
	private emit: (page: Owner, client: string, event: Transfer) => void;
	constructor(owner: BrowserFiles["owner"], emit: BrowserFiles["emit"]) {
		this.owner = owner;
		this.emit = emit;
	}
	async start() {
		this.directory = await fs.mkdtemp(path.join(tmpdir(), "pi-web-save-"));
		return this.directory;
	}
	clear(page: Owner) {
		this.inputs.delete(page.id);
		for (const [id, item] of this.pending)
			if (item.page === page) this.pending.delete(id);
	}
	choose(page: Owner, node: number) {
		const client = this.owner(page);
		if (!client || !Number.isInteger(node)) return;
		const ticket = randomUUID();
		this.inputs.set(page.id, { ticket, node, client });
		this.emit(page, client, { kind: "choose", ticket });
	}
	async upload(
		page: Owner,
		client: string,
		ticket: string,
		name: string,
		data: string,
		attach: (node: number, file: string) => Promise<void>,
	) {
		const request = this.inputs.get(page.id);
		if (
			!request ||
			request.client !== client ||
			request.ticket !== ticket ||
			this.owner(page) !== client
		)
			throw Error("文件选择已失效");
		this.inputs.delete(page.id);
		if (
			data.length > Math.ceil(limit / 3) * 4 ||
			Buffer.byteLength(data, "base64") > limit
		)
			throw Error("文件超过 8 MiB");
		const dir = await fs.mkdtemp(path.join(tmpdir(), "pi-web-pick-"));
		try {
			const file = path.join(dir, filename(name));
			await fs.writeFile(file, Buffer.from(data, "base64"), {
				flag: "wx",
				mode: 0o600,
			});
			if (this.owner(page) !== client) throw Error();
			await attach(request.node, file);
			setTimeout(
				() => void fs.rm(dir, { recursive: true, force: true }).catch(() => {}),
				1800000,
			).unref();
		} catch {
			await fs.rm(dir, { recursive: true, force: true });
			throw Error("文件选择已失效");
		}
	}
	begin(page: Owner, guid: string, name: string) {
		const client = this.owner(page);
		if (client) this.pending.set(guid, { page, client, name: filename(name) });
	}
	async progress(
		guid: string,
		state: string,
		received: number,
		cancel: () => Promise<unknown>,
	) {
		if (!this.directory || !/^[-a-f0-9]{36}$/i.test(guid)) return;
		const item = this.pending.get(guid);
		if (state === "inProgress" && received <= limit && item) return;
		this.pending.delete(guid);
		if (state === "inProgress") await cancel().catch(() => {});
		const file = path.join(this.directory, guid);
		try {
			if (!item || this.owner(item.page) !== item.client) return;
			if (state !== "completed" || (await fs.stat(file)).size > limit)
				throw Error();
			const data = await fs.readFile(file, "base64");
			if (this.owner(item.page) === item.client)
				this.emit(item.page, item.client, {
					kind: "download",
					name: item.name,
					data,
				});
		} catch {
			if (item)
				this.emit(item.page, item.client, {
					kind: "error",
					message: "下载失败或超过 8 MiB",
				});
		} finally {
			await fs.rm(file, { force: true }).catch(() => {});
		}
	}
}
