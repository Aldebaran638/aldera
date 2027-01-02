// 编辑用户消息的附件保留：只换用户写的文字，保留 Skill 注入块、上传文件引用和图片。
import assert from "node:assert/strict";
import test from "node:test";
import { editedUserMessage } from "../server/sessions/edit-message.mts";

test("纯文字消息只替换文字", () => {
  assert.deepEqual(editedUserMessage("原来的文字", "改过的文字"), { text: "改过的文字", input: "改过的文字", images: [] });
});

test("带 Skill、图片和上传文件的消息保留原附件与提示", () => {
  const skill = '<skill name="demo" location="/skills/demo/SKILL.md">\n# Demo body\n</skill>';
  const upload = "\n📎 用户上传了文件 uploads/note.txt,请读取处理。";
  const video = "\n📎 用户上传了视频 uploads/clip.mp4,请查看或处理。";
  const image = { type: "image" as const, data: "QUFB", mimeType: "image/png" };
  const content = [
    { type: "text" as const, text: `${skill}\n\n原来的文字${upload}${video}` },
    { type: "text" as const, text: "[Image: original 2x2, displayed at 1x1. Multiply coordinates by 2.00 to map to original image.]" },
    image,
  ];
  const edited = editedUserMessage(content, "改过的文字");
  assert.equal(edited.text, "改过的文字");
  assert.equal(edited.input, `${skill}\n\n改过的文字${upload}${video}`);
  assert.deepEqual(edited.images, [image]);
});

test("空文字但保留附件时允许保存，什么都没有时拒绝", () => {
  const image = { type: "image" as const, data: "QUFB", mimeType: "image/png" };
  const onlyImage = editedUserMessage([image], "   ");
  assert.equal(onlyImage.input, "（用户上传了图片，请查看）");
  assert.deepEqual(onlyImage.images, [image]);
  const onlyNote = editedUserMessage("原文字\n📎 用户上传了文件 uploads/a.txt,请读取处理。", "");
  assert.match(onlyNote.input, /uploads\/a\.txt/);
  assert.throws(() => editedUserMessage("原文字", "   "), /不能为空/);
});
