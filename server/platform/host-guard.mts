// One decision: does a kill-style command target the Mobile host itself?
//
// This is a guard against a slip, not a security boundary. It reads the command line as text, so a
// determined author can phrase the same kill in a way this misses (a shell-built string, a script
// file, an alias). What it does guarantee: an isolated test port or a workspace path that happens to
// contain the project name is not mistaken for the host.
//
// Judged by target (pid, port, host entry file), never by words in the line: the workspace path
// contains "pi-mobile", which used to block every kill here, isolated test ports included.

// A read-only service query may share a shell invocation with a health probe of the host.
const CONTROL = /\b(?:kill-port|killall|pkill|kill|fuser|systemctl|pm2|service(?=\s+pi-mobile(?:\.service)?\s+(?:stop|restart|reload)))\b/g;
const QUERY = /^systemctl(?:[ \t]+--[\w-]+)*[ \t]+(?:is-active|is-enabled|is-failed|status|show|list-units|list-timers|list-unit-files|cat)\b|^kill\s+-0(?:\s|$)/;
// Only numbers that read as a port count: ":4790", "tcp:4790", "-ti:4790", "4790/tcp".
const PORTS = /(?:tcp:|-ti:|:)(\d{2,5})\b|\b(\d{2,5})\/tcp\b/g;

export type HostTargets = {
	pids: number[];
	ports: number[];
};

/** Return only the offending program name; do not echo arguments that may contain secrets. */
export function hostStopCommand(command: string, targets: HostTargets) {
	for (const match of command.matchAll(CONTROL)) {
		const tail = command.slice(match.index);
		if (QUERY.test(tail)) continue;
		// Keep the producer of a pipeline such as lsof | xargs kill in the same check.
		const before = command.slice(0, match.index).split(/[;\n]|&&|\|\|/).at(-1) ?? "";
		const segment = before + tail.split(/[;\n]|&&|\|\|/, 1)[0];
		if (namesHost(segment, targets)) return match[0];
	}
}

function namesHost(command: string, targets: HostTargets) {
	if (targets.ports.some(port => new RegExp(`\\bkill-port\\s+${port}\\b`).test(command))) return true;
	for (const match of command.matchAll(PORTS)) {
		const port = Number(match[1] ?? match[2]);
		if (targets.ports.includes(port)) return true;
	}
	if (targets.pids.some((pid) => new RegExp(`\\b${pid}\\b`).test(command))) return true;
	// A broad node kill would take the host with it; a bare name or path does not.
	if (/\b(?:pkill|killall)\b[^\n;]*\bnode\b/.test(command)) return true;
	if (/\b(?:supervisor\.mjs|recovery-page\.mjs)\b/.test(command)) return true;
	// A registered service name is a host target; the same word inside a path is not.
	return /\b(?:systemctl|pm2|service)\b[^\n;]*\bpi-mobile\b/.test(command);
}
