// The host owns this private directory. A complete installation becomes visible in one rename.
import fs from "node:fs";
import path from "node:path";
import { parseManifest } from "./manifest.mts";
import { verifyPluginPackage } from "./package.mts";

type Pin = Parameters<typeof verifyPluginPackage>[2];
type RecordPin = Pin & { previous?: Pin };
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
			writeVersion(path.join(stage, "versions", manifest.version), files, bytes);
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
		const { manifest, files } = verifyPluginPackage(pin.source, readPrivate(bundlePath(base, versionDir)), pin, graph.slice(1));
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
		return { manifest, data, versionDir, source: pin.source, sha256: pin.sha256, files, previous: pin.previous?.version };
	}

	/** Read the prior artifact from this installation only, never from a client path. */
	previous(id: string) {
		const { base, pin: current } = this.location(id);
		const pin = current.previous;
		if (!pin || pin.id !== id || !/^\d+\.\d+\.\d+$/.test(pin.version)) throw new Error("No previous release");
		const version = path.join(base, "versions", pin.version);
		checkDirectory(version);
		return { pin, bytes: readPrivate(bundlePath(base, version)) };
	}

	/** Only release.json selects executable code. A failed probe never moves that pointer. */
	async replace(bytes: Uint8Array, pin: Pin, expected: string,
		probe: (candidate: ReturnType<PluginStore["open"]>) => Promise<void>) {
		const { base, pin: current } = this.location(pin.id);
		const old = this.open(pin.id);
		if (old.sha256 !== expected || pin.publisher !== current.publisher || pin.version === current.version) throw new Error("Plugin release changed");
		const others = () => this.list().filter(item => item.id !== pin.id);
		const { manifest, files } = verifyPluginPackage(pin.source, bytes, pin, others());
		if (manifest.data.version !== old.manifest.data.version || manifest.service.mode !== old.manifest.service.mode) {
			throw new Error("Plugin：数据格式或托管方式改变，需手动迁移");
		}
		const stage = fs.mkdtempSync(path.join(base, ".candidate-"));
		try {
			const versionDir = path.join(stage, "code");
			writeVersion(versionDir, files, bytes);
			const data = path.join(stage, "data");
			if (manifest.service.mode === "managed") copyData(old.data, data);
			await probe({ manifest, data, versionDir, source: pin.source, files, sha256: pin.sha256, previous: current.version });
			if (this.location(pin.id).pin.sha256 !== expected) throw new Error("Plugin release changed");
			verifyPluginPackage(pin.source, bytes, pin, others());
			const dest = path.join(base, "versions", pin.version);
			if (fs.lstatSync(dest, { throwIfNoEntry: false })) {
				checkDirectory(dest);
				if (!readPrivate(bundlePath(base, dest)).equals(bytes)) throw new Error("Plugin version conflict");
				for (const [name, text] of files) {
					checkDirectory(path.dirname(path.join(dest, name)));
					if (!readPrivate(path.join(dest, name)).equals(Buffer.from(text))) throw new Error("Installed plugin changed");
				}
			} else fs.renameSync(versionDir, dest);
			const backup = path.join(stage, "backup");
			copyData(old.data, backup);
			const saved = path.join(base, `backup-${expected}`);
			fs.rmSync(saved, { recursive: true, force: true });
			fs.renameSync(backup, saved);
			const { previous: unused, ...previous } = current;
			const pointer = path.join(stage, "release.json");
			fs.writeFileSync(pointer, JSON.stringify({ ...pin, previous }), exclusive);
			fs.renameSync(pointer, path.join(base, "release.json"));
		} finally { fs.rmSync(stage, { recursive: true, force: true }); }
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
		const { base } = this.location(id);
		for (const name of fs.readdirSync(base)) {
			if (/^backup-[a-f0-9]{64}$/.test(name)) fs.rmSync(path.join(base, name), { recursive: true });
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
		const pin: RecordPin = JSON.parse(readPrivate(path.join(base, "release.json")).toString());
		if (pin.id !== id || !/^[a-f0-9]{64}$/.test(pin.sha256) || typeof pin.version !== "string" || !/^\d+\.\d+\.\d+$/.test(pin.version) || typeof pin.source !== "string") {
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

function writeVersion(dir: string, files: Map<string, string>, bytes: Uint8Array) {
	fs.mkdirSync(dir, { ...directory, recursive: true });
	for (const [name, text] of files) {
		const file = path.join(dir, name);
		fs.mkdirSync(path.dirname(file), { ...directory, recursive: true });
		fs.writeFileSync(file, text, exclusive);
	}
	fs.writeFileSync(path.join(dir, "bundle"), bytes, exclusive);
}

// First-generation installs kept their only bundle at the installation root.
function bundlePath(base: string, version: string) {
	const file = path.join(version, "bundle");
	return fs.lstatSync(file, { throwIfNoEntry: false }) ? file : path.join(base, "bundle");
}

function copyData(source: string, destination: string) {
	fs.cpSync(source, destination, { recursive: true, filter(file) {
		const stat = fs.lstatSync(file);
		if (!stat.isDirectory() && !stat.isFile()) throw new Error("Unsafe plugin data");
		return true;
	} });
}
