// Standalone, local operator service. No raw Docker arguments, paths, exec or delete on the wire.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const socket = process.env.CONTAINER_GATEWAY_SOCKET;
const token = process.env.CONTAINER_GATEWAY_TOKEN;
const owner = process.env.CONTAINER_GATEWAY_OWNER;
delete process.env.CONTAINER_GATEWAY_TOKEN;
if (!socket || !path.isAbsolute(socket) || !token || !/^[a-zA-Z0-9._~-]{16,512}$/.test(token) || !owner || !/^[a-f0-9]{32}$/.test(owner)) throw new Error("Invalid container service configuration");
const dir = fs.lstatSync(path.dirname(socket));
if (!dir.isDirectory() || dir.mode & 0o077 || dir.uid !== process.getuid?.()) throw new Error("Expected private directory");
const label = `aldera.manager=${owner}`;
const namePattern = /^[a-z][a-z0-9-]{2,40}$/;

function docker(...args: string[]) {
	return execFileSync("docker", args, { encoding: "utf8", timeout: 12000, stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function list() {
	const rows = docker("ps", "-a", "--no-trunc", "--filter", `label=${label}`, "--format", "{{.ID}}\t{{.Names}}\t{{.State}}");
	return rows.split("\n").filter(Boolean).map(row => {
		const [id, name, state] = row.split("\t");
		if (!/^[a-f0-9]{64}$/.test(id) || !namePattern.test(name)) throw new Error("Unexpected target");
		return { id, name, state };
	});
}

function manage(op: unknown, name: unknown, id: unknown) {
	if (op === "list") return list();
	if (typeof name !== "string" || !namePattern.test(name)) throw new Error("Invalid target");
	if (op === "create") {
		// Anonymous volumes are unique even when a name has been reused. Never inherit a default bridge.
		docker("create", "--pull=never", "--name", name, "--label", label, "--label", "pi-mobile.managed=1", "--network=none",
			"--security-opt=no-new-privileges", "--mount", "type=volume,target=/workspace", "--mount", "type=volume,target=/home/node/.pi", "pi-mobile-dev:1");
	} else {
		const item = list().find(entry => entry.name === name && entry.id === id);
		if (!item || (op !== "start" && op !== "stop")) throw new Error("Unmanaged target");
		docker(op, item.id);
	}
	return list();
}

http.createServer(async (req, res) => {
	if (req.headers.authorization !== `Bearer ${token}`) return res.writeHead(401).end();
	if (req.method === "GET" && req.url === "/healthz") {
		try { docker("version", "--format", "{{.Server.Version}}"); return res.end("{}"); }
		catch { return res.writeHead(503).end(); }
	}
	if (req.method !== "POST" || req.url !== "/invoke") return res.writeHead(404).end();
	try {
		let data = "";
		for await (const chunk of req) {
			data += chunk;
			if (data.length > 1024) return res.writeHead(413).end();
		}
		const { op, name, id } = JSON.parse(data);
		res.end(JSON.stringify({ items: manage(op, name, id) }));
	} catch { res.writeHead(409).end(); }
}).listen(socket, () => process.send?.("ready"));
