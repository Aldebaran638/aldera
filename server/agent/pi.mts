// The only host dependency on the installed, compiled Pi SDK.
import {DefaultResourceLoader as SdkLoader} from '@aldebaran638/pi-runtime';
import {webTools} from './web-tools.mts';

// Replace the legacy user extension only for Mobile, including loader reloads.
export class DefaultResourceLoader extends SdkLoader {
  constructor(options: NonNullable<ConstructorParameters<typeof SdkLoader>[0]>) {
    super({...options, extensionFactories:[...(options.extensionFactories??[]),webTools],
      extensionsOverride(base){
        const loaded=options.extensionsOverride?.(base)??base;
        return {...loaded,extensions:loaded.extensions.filter(e=>!/(^|\/)pi-web-fetch(\/|$)/.test(e.resolvedPath))};
      }});
  }
}
export {
  allToolNames, applyHttpProxySettings, CollaborationControls, configureHttpDispatcher,
  createAgentSession, createAgentSessionServices, createToolUse,
  evaluateToolPermission, getAgentDir, getPermissionProjectRoot, getSupportedThinkingLevels,
  ModelRuntime, PersistentTerminals, ProjectPermissionStore, SessionManager, SettingsManager,
  SUMMARIZATION_PROMPT, SUMMARIZATION_SYSTEM_PROMPT, theme, toolPermissionFingerprint,
  TOOL_USE_INTRO, TURN_PREFIX_SUMMARIZATION_PROMPT, UPDATE_SUMMARIZATION_PROMPT,
} from "@aldebaran638/pi-runtime";
export type {
  AgentSession, AgentSessionEvent, AssistantMessage, BackgroundQuestionSummary,
  ExtensionAPI, ExtensionContext, ExtensionUIContext, ExtensionUIDialogOptions, ExtensionWidgetOptions, ImageContent,
  ModelSelection, PermissionMode, PermissionRule, QuestionAnswer, QuestionRequest,
  SummarizationPrompts, TerminalCommandResult, TerminalInfo, Theme, ThinkingLevel,
  ToolUseAction, UserMessage,
} from "@aldebaran638/pi-runtime";
export const runtimeEntry = new URL(import.meta.resolve("@aldebaran638/pi-runtime"));
