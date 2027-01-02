// 编辑用户消息时只替换用户写的文字，保留原消息里的图片、上传文件引用和 Skill 注入块。
import type { ImageContent, UserMessage } from "../agent/pi.mts";

export interface EditedUserMessage {
	text: string;
	input: string;
	images: ImageContent[];
}

const UPLOAD_NOTE = /[\r\n]*📎?\s*用户上传了(?:文件|视频)\s+uploads\/[^,\n]+?[,，]\s*(?:请读取处理|请查看或处理)。/g;
const SKILL_BLOCK = /<skill name="[^"]+" location="[^"]+">\n[\s\S]*?\n<\/skill>/g;

export function editedUserMessage(content: UserMessage["content"], edited: string): EditedUserMessage {
	const raw = typeof content === "string" ? content : content.filter(block => block.type === "text").map(block => block.text).join("\n");
	const images: ImageContent[] = typeof content === "string" ? []
		: content.filter(block => block.type === "image").map(block => ({ type: "image", data: block.data, mimeType: block.mimeType }));
	const skills = raw.match(SKILL_BLOCK) ?? [];
	const notes = raw.match(UPLOAD_NOTE) ?? [];
	const body = edited.trim() ? edited : "";
	if (!body && !images.length && !notes.length && !skills.length) throw new Error("消息内容不能为空");
	let input = skills.join("\n\n");
	if (body) input += `${input ? "\n\n" : ""}${body}`;
	if (notes.length) input += notes.join("");
	if (!input && images.length) input = "（用户上传了图片，请查看）";
	return { text: edited, input, images };
}
