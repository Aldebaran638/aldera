// Video uploads keep their poster next to the stored file; the message note keeps the uploads path.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {storeQueueUploads} from "../server/sessions/queue-uploads.mts";

const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pi-video-upload-"));
try {
	const video = Buffer.from("fake-mp4-bytes");
	const poster = Buffer.from("fake-jpeg-cover");
	const result = storeQueueUploads(cwd, [{
		name: "clip.mp4",
		mime: "video/mp4",
		data: video.toString("base64"),
		isImage: false,
		isVideo: true,
		poster: `data:image/jpeg;base64,${poster.toString("base64")}`,
	}]);
	assert.equal(result.files.length, 1);
	assert.equal(result.files[0]?.isVideo, true);
	assert.equal(result.files[0]?.path, path.join("uploads", "clip.mp4"));
	assert.equal(result.images.length, 0, "video is not sent as model image content");
	assert.deepEqual(fs.readFileSync(path.join(cwd, "uploads", "clip.mp4")), video);
	assert.deepEqual(fs.readFileSync(path.join(cwd, "uploads", "clip.mp4.poster.jpg")), poster);
	assert.match(result.notes, /uploads\/clip\.mp4/);
	console.log("PASS video upload: stored file, sidecar poster, upload note");
} finally {
	fs.rmSync(cwd, {recursive: true, force: true});
}
process.exit(0);
