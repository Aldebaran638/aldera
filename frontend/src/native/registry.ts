// Built-in application registrations. Kept separate from the page shell and from backend routing.
import type {NativeApp,NativeAppGroup} from "./types";
import {labApp} from "./apps/lab";
import {cockpitApp} from "./apps/cockpit";
import {usageApp} from "./apps/usage";
import {promptsApp} from "./apps/prompts";
import {skillsApp} from "./apps/skills";
import {networkApp} from "./apps/network";
import {requestsApp} from "./apps/requests";
import {feedbackApp} from "./apps/feedback";
import {containerApp} from "./apps/container";

export type {NativeApp,NativeAppGroup,NativePageApp,NativeTargetApp,NativePageScreen,NativeTargetScreen} from "./types";

export const GROUP_TITLES:Record<NativeAppGroup,string>={work:"工作台",observe:"能力与观测",ops:"运维与系统"};

export const nativeApps:readonly NativeApp[]=[
  labApp,
  cockpitApp,
  usageApp,
  promptsApp,
  skillsApp,
  networkApp,
  requestsApp,
  feedbackApp,
  containerApp,
];

export function isNativePageScreen(screen:string):boolean{
  return nativeApps.some(app=>app.kind==="page"&&app.screen===screen);
}
