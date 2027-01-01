// Store uploaded queue attachments under <cwd>/uploads and report Pi image blocks plus prompt notes.
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { ImageContent } from "../agent/pi.mts";

export interface StoredQueueFile {
	name: string;
	mime: string;
	isImage: boolean;
	isVideo?: boolean;
	path: string;
	size: number;
}

/** Prompt note for an uploaded file; videos ask the model to look/view, other files to read. */
export function uploadNote(file: {path: string; isVideo?: boolean}): string {
	return file.isVideo ? `\n📎 用户上传了视频 ${file.path},请查看或处理。` : `\n📎 用户上传了文件 ${file.path},请读取处理。`;
}

export interface StoredUploads {
	files: StoredQueueFile[];
	images: ImageContent[];
	notes: string;
}

/** Save each base64 attachment atomically-ish in the workspace uploads folder and classify it. */
export function storeQueueUploads(cwd: string, rawFiles: unknown[]): StoredUploads {
	const files: StoredQueueFile[] = [];
	const images: ImageContent[] = [];
	let notes = "";
	const upDir = path.join(cwd, "uploads");
	try { fs.mkdirSync(upDir, { recursive: true }); } catch { /* The write below reports failures. */ }
	for (const raw of rawFiles) {
		const f = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
		const name = path.basename(String(f.name ?? "")); // basename 去目录，防穿越
		const data = String(f.data ?? "");
		if (!name || !data) throw new Error("附件无效，消息未发送");
		let stored = name;
		try {
			const bytes = Buffer.from(data, "base64");
			try { fs.writeFileSync(path.join(upDir, stored), bytes, { flag: "wx" }); }
			catch (error) {
				if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
				stored = `${randomUUID()}-${name}`;
				fs.writeFileSync(path.join(upDir, stored), bytes, { flag: "wx" });
			}
		} catch (error) {
			throw new Error(`上传保存失败：${name}，消息未发送`, { cause: error });
		}
		if (f.isVideo === true && typeof f.poster === "string") {
			const poster = f.poster.slice(f.poster.indexOf(",") + 1);
			if (poster.length > 0 && poster.length <= 512 * 1024) {
				try { fs.writeFileSync(path.join(upDir, `${stored}.poster.jpg`), Buffer.from(poster, "base64"), { flag: "wx" }); } catch { /* The video still plays without a cover. */ }
			}
		}
		files.push({
			name,
			mime: String(f.mime ?? "application/octet-stream"),
			isImage: f.isImage === true,
			...(f.isVideo === true ? { isVideo: true } : {}),
			path: path.join("uploads", stored),
			size: Buffer.byteLength(data, "base64"),
		});
		if (f.isImage === true) images.push({ type: "image", data, mimeType: String(f.mime ?? "image/png") });
		else notes += uploadNote({ path: path.join("uploads", stored), isVideo: f.isVideo === true });
	}
	return { files, images, notes };
}
