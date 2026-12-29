import {lazy} from "react";
import type {NativePageApp} from "../types";

export const promptsApp:NativePageApp={
  screen:"prompts",name:"来源总览",icon:"ui.sources",kind:"page",group:"observe",
  Page:lazy(()=>import("../../screens/PromptSources")),
};
