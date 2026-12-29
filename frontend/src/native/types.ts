import type {ComponentType,LazyExoticComponent} from "react";
import type {IconSlot} from "../components/common/Icon";

// Sidebar grouping: daily work / capability and observation / operations.
export type NativeAppGroup="work"|"observe"|"ops";
export type NativePageScreen="lab"|"cockpit"|"qwen"|"prompts"|"skills"|"network"|"requests"|"feedback";
export type NativeTargetScreen="container";

export type NativePageApp={
  screen:NativePageScreen;
  name:string;
  icon:IconSlot;
  kind:"page";
  Page:LazyExoticComponent<ComponentType>;
  group:NativeAppGroup;
};

export type NativeTargetApp={
  screen:NativeTargetScreen;
  name:string;
  icon:IconSlot;
  kind:"target";
  target:{cwd:string;sessionFile:string};
  group:NativeAppGroup;
};

export type NativeApp=NativePageApp|NativeTargetApp;
