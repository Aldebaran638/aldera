// Protocol fixture: one private readiness line; no access to platform secrets or user services.
import http from "node:http";
import { createInterface } from "node:readline";

const input = createInterface({ input: process.stdin });
input.once("close", () => process.exit(0));
input.once("line", line => {
	const { token, socketPath } = JSON.parse(line);
	const server = http.createServer((req, res) => {
		if (req.headers.authorization !== `Bearer ${token}`) return res.writeHead(401).end();
		if (req.url === "/health") return res.end("ok");
		res.writeHead(404).end();
	});
	if (socketPath) server.listen(socketPath, () => process.stdout.write("ready\n"));
	else server.listen(0, "127.0.0.1", () => process.stdout.write(`${server.address().port}\n`));
});
