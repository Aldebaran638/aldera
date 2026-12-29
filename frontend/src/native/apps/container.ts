import {containerTarget} from "../../domain/container";
import type {NativeTargetApp} from "../types";

// The dev container opens the normal chat screen on its own target; it never creates a host session.
export const containerApp:NativeTargetApp={
  screen:"container",name:"开发容器",icon:"ui.container",kind:"target",target:containerTarget,group:"work",
};
