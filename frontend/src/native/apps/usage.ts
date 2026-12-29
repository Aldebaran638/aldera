import {lazy} from "react";
import type {NativePageApp} from "../types";

export const usageApp:NativePageApp={
  screen:"qwen",name:"用量与观测",icon:"ui.usage",kind:"page",group:"observe",
  Page:lazy(()=>import("../../screens/AiUsage")),
};
