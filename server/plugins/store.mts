// The host owns this private directory. A complete installation becomes visible in one rename.
import fs from "node:fs";
import path from "node:path";
import { parseManifest } from "./manifest.mts";
import { verifyPluginPackage } from "./package.mts";

type Pin = Parameters<typeof verifyPluginPackage>[2];
const directory = { mode: 0o700 };
const exclusive = { mode: 0o600, flag: "wx" };

export class PluginStore {
	readonly root: string;

	constructor(root: string) {
		this.root = path.resolve(root);
	}

	install(source: string, bytes: Uint8Array, pin: Pin) {
		const { manifest, files } = verifyPluginPackage(source, bytes, pin, this.list());
		fs.mkdirSync(this.root, { ...directory, recursive: true });
		checkDirectory(this.root);
		this.ensureData(manifest.id);
		const stage = fs.mkdtempSync(path.join(this.root, ".install-"));
		try {
			const version = path.join(stage, "versions", manifest.version);
			fs.mkdirSync(version, { ...directory, recursive: true });
			for (const [name, text] of files) {
				const file = path.join(version, name);
				fs.mkdirSync(path.dirname(file), { ...directory, recursive: true });
				fs.writeFileSync(file, text, exclusive);
			}
			fs.writeFileSync(path.join(stage, "bundle"), bytes, exclusive);
			fs.writeFileSync(path.join(stage, "release.json"), JSON.stringify({
				id: manifest.id, version: manifest.version, publisher: manifest.publisher, source, sha256: pin.sha256,
			}), exclusive);
			const destination = path.join(this.root, manifest.id);
			if (fs.lstatSync(destination, { throwIfNoEntry: false })) throw new Error("Plugin destination occupied");
			fs.renameSync(stage, destination);
		} catch (error) {
			fs.rmSync(stage, { recursive: true, force: true });
			throw error;
		}
		return manifest;
	}

	list() {
		if (!fs.lstatSync(this.root, { throwIfNoEntry: false })) return [];
		checkDirectory(this.root);
		return fs.readdirSync(this.root).filter(id => !id.startsWith(".")).map(id => this.readManifest(id));
	}

	private readManifest(id: string) {
		const { versionDir } = this.location(id);
		const manifest = parseManifest(JSON.parse(readPrivate(path.join(versionDir, "plugin.json")).toString()));
		if (manifest.id !== id || manifest.version !== path.basename(versionDir)) throw new Error("Invalid installation");
		return manifest;
	}

	open(id: string) {
		const { base, pin, versionDir } = this.location(id);
		// A damaged unrelated release must not block starting a healthy plugin.
		const seen = new Set([id]);
		const graph = [this.readManifest(id)];
		for (const node of graph) {
			for (const dependency of node.dependencies) {
				if (seen.has(dependency.id)) continue;
				seen.add(dependency.id);
				graph.push(this.readManifest(dependency.id));
			}
		}
		const { manifest, files } = verifyPluginPackage(pin.source, readPrivate(path.join(base, "bundle")), pin, graph.slice(1));
		for (const [name, text] of files) {
			const file = path.join(versionDir, name);
			checkDirectory(path.dirname(file));
			if (!readPrivate(file).equals(Buffer.from(text))) throw new Error("Installed plugin changed");
		}
		const data = this.ensureData(id);
		const legacy = path.join(base, "data");
		if (fs.lstatSync(legacy, { throwIfNoEntry: false })) {
			if (fs.readdirSync(data).length) throw new Error("Ambiguous plugin data");
			fs.rmdirSync(data);
			fs.renameSync(legacy, data);
		}
		return { manifest, data, versionDir, sha256: pin.sha256, files };
	}

	/** Bytes and file count in this plugin's private data directory (never follows links). */
	usage(id: string) {
		if (!/^[a-z][a-z0-9-]{0,47}$/.test(id)) throw new Error("Invalid plugin id");
		const data = path.join(this.root, ".data", id);
		if (!fs.lstatSync(data, { throwIfNoEntry: false })) return { bytes: 0, files: 0 };
		checkDirectory(data);
		let bytes = 0;
		let files = 0;
		const walk = (dir: string) => {
			for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
				if (files >= 50_000) return;
				const file = path.join(dir, entry.name);
				if (entry.isDirectory()) walk(file);
				else if (entry.isFile()) {
					files++;
					bytes += fs.lstatSync(file).size;
				}
			}
		};
		walk(data);
		return { bytes, files };
	}

	/** Drop one plugin's private data only; code and release records stay installed. */
	clearData(id: string) {
		if (!/^[a-z][a-z0-9-]{0,47}$/.test(id)) throw new Error("Invalid plugin id");
		checkDirectory(this.root);
		const data = path.join(this.root, ".data", id);
		if (fs.lstatSync(data, { throwIfNoEntry: false })) {
			checkDirectory(data);
			fs.rmSync(data, { recursive: true });
		}
		this.ensureData(id);
		return data;
	}

	/** Remove code and release records, deliberately retaining the private data directory. */
	uninstall(id: string) {
		if (!/^[a-z][a-z0-9-]{0,47}$/.test(id)) throw new Error("Invalid plugin id");
		checkDirectory(this.root);
		const base = path.join(this.root, id);
		checkDirectory(base);
		const data = this.ensureData(id);
		const legacy = path.join(base, "data");
		if (fs.lstatSync(legacy, { throwIfNoEntry: false })) {
			if (fs.readdirSync(data).length) throw new Error("Ambiguous plugin data");
			fs.rmdirSync(data);
			fs.renameSync(legacy, data);
		}
		fs.rmSync(base, { recursive: true });
		return data;
	}

	private ensureData(id: string) {
		const folder = path.join(this.root, ".data");
		fs.mkdirSync(folder, { ...directory, recursive: true });
		checkDirectory(folder);
		const data = path.join(folder, id);
		fs.mkdirSync(data, { ...directory, recursive: true });
		checkDirectory(data);
		return data;
	}

	private location(id: string) {
		if (!/^[a-z][a-z0-9-]{0,47}$/.test(id)) throw new Error("Invalid plugin id");
		const base = path.join(this.root, id);
		checkDirectory(this.root);
		checkDirectory(base);
		const pin: Pin = JSON.parse(readPrivate(path.join(base, "release.json")).toString());
		if (pin.id !== id || typeof pin.version !== "string" || !/^\d+\.\d+\.\d+$/.test(pin.version) || typeof pin.source !== "string") {
			throw new Error("Invalid release record");
		}
		checkDirectory(path.join(base, "versions"));
		const versionDir = path.join(base, "versions", pin.version);
		checkDirectory(versionDir);
		return { base, pin, versionDir };
	}
}

function checkDirectory(dir: string) {
	const stat = fs.lstatSync(dir);
	if (!stat.isDirectory() || (stat.mode & 0o077) || stat.uid !== process.getuid?.()) throw new Error("Unsafe plugin directory");
}

function readPrivate(file: string) {
	const stat = fs.lstatSync(file);
	if (!stat.isFile() || stat.size > 4194304 || (stat.mode & 0o077) || stat.uid !== process.getuid?.()) throw new Error("Unsafe plugin file");
	return fs.readFileSync(file);
}
