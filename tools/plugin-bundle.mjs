#!/usr/bin/env node
// Pack a v1 plugin directory into the text-only bundle consumed by Aldera.
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(process.argv[2] ?? "");
const output = path.resolve(process.argv[3] ?? "");
if (!root || !output || !fs.statSync(root, { throwIfNoEntry: false })?.isDirectory()) {
	console.error("usage: node tools/plugin-bundle.mjs <plugin-directory> <bundle.json>");
	process.exitCode = 2;
} else {
	const names = [];
	const walk = (dir) => {
		for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name))) {
			const file = path.join(dir, entry.name);
			if (entry.isDirectory()) walk(file);
			else if (entry.isFile()) names.push(path.relative(root, file).split(path.sep).join("/"));
			else throw new Error(`unsupported plugin entry: ${file}`);
		}
	};
	walk(root);
	const entries = names.map(name => [name, fs.readFileSync(path.join(root, name), "utf8")]);
	if (!entries.some(([name]) => name === "plugin.json")) throw new Error("plugin.json is required");
	fs.writeFileSync(output, JSON.stringify(entries));
	console.log(`wrote ${output}`);
}
