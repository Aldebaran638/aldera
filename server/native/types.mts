// Shared contracts for native application route modules.
import type http from "node:http";
import type { SessionLike } from "../sessions/session-tools.mts";
import type { SkillsSource } from "../skills/session-skills.mts";
import type { Trace as importedTrace } from "../sessions/session-events.mts";

export type AppMode = "authenticated" | "anonymous";

export type AppResult = {
	code: number;
	body: unknown;
	type?: string;
	headers?: Record<string, string>;
};

/** How the tools view reaches a live session: the caller owns the session table. */
export type SessionLookup = (sessionFile: string) => {
	session: SessionLike & SkillsSource & { setActiveToolsByName(names: string[]): void };
	/** The session's bounded trace, when the caller keeps one. */
	trace?: Pick<importedTrace, "list">;
} | undefined;

export interface NativeRequestContext {
	req: http.IncomingMessage;
	url: URL;
	mode: AppMode;
	grantPath: string;
	port: number;
	lookup?: SessionLookup;
	onFeedbackToggle?: (enabled: boolean) => void;
	onPluginsChanged?: () => void;
	/** Populated after the common method/query guard, as in the legacy appResponse path. */
	apps?: string[];
}
