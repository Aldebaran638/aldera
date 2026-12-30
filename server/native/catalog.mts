// Native apps are independent of plugin credentials.
import type { AppMode } from './types.mts';

export function enabledApps(mode: AppMode) {
	return mode === 'authenticated' ? ["container", "qwen", "opencode-go", "prompts", "network", "tools", "requests", "skills", "feedback", "lab"] : [];
}
