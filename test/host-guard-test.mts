// The host self-destruction guard, judged by target rather than by words in the command line.
import assert from "node:assert/strict";
import { hostStopCommand, type HostTargets } from "../server/platform/host-guard.mts";

const targets: HostTargets = { pids: [1111, 2222], ports: [4780, 4781] };
const blocked = [
	"kill 1111",
	"kill -9 2222",
	"kill $(lsof -ti:4780)",
	"kill $(lsof -ti:tcp:4781)",
	"fuser -k 4780/tcp",
	"pkill -f node",
	"killall node",
	"kill -9 $(pgrep -f supervisor.mjs)",
	"systemctl restart pi-mobile",
	"systemctl --user is-active pi-mobile; systemctl --user stop pi-mobile",
	"systemctl --user status pi-mobile && kill 1111",
	"service pi-mobile stop",
	"kill-port 4781",
	"lsof -ti:4781 | xargs kill",
];
const allowed = [
	// A workspace path that happens to contain the project name is not a host target.
	"cd /home/aldebaran/workspace/pi/pi-mobile && kill 2494148",
	"kill $(lsof -ti:4790)",
	"kill $(lsof -ti:tcp:4791)",
	"fuser -k 4791/tcp",
	"rm -rf /tmp/pimobile-test.log",
	"bash run-test.sh",
	"curl http://127.0.0.1:4781/api/apps; systemctl --user is-active aldera-searxng-update.timer; docker ps",
	"systemctl --user status pi-mobile.service",
	"systemctl --user list-units | grep pi-mobile",
	"kill -0 1111",
	"kill 2494148 && curl http://127.0.0.1:4781/",
	"kill -- -1234",
];
for (const command of blocked) assert.ok(hostStopCommand(command, targets), `should block: ${command}`);
for (const command of allowed) assert.equal(hostStopCommand(command, targets), undefined, `should allow: ${command}`);
console.log(`PASS host guard: ${blocked.length} host targets blocked, ${allowed.length} workspace/test targets allowed`);