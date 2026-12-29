// Availability catalog for optional host applications (native modules plus external opt-ins).
import { statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { AppMode } from "./types.mts";

// Host opt-in is a file this user placed here; nothing else has to be configured.
export const DEFAULT_GRANT = join(homedir(), ".cockpit-mobile", "mobile.grant");

// Discovery stats the grant and never contacts Cockpit or opens its credential.
export function enabledApps(mode: AppMode, grantPath = process.env.PI_MOBILE_COCKPIT_GRANT ?? DEFAULT_GRANT) {
	if (mode !== "authenticated") return [];
	const apps = ["container", "qwen", "opencode-go", "prompts", "network", "tools", "requests", "skills", "feedback", "lab"];
	return statSync(grantPath, { throwIfNoEntry: false })?.isFile() ? ["cockpit", ...apps] : apps;
}
