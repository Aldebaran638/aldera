import {lazy} from "react";
import type {NativePageApp} from "../types";

export const skillsApp:NativePageApp={
  screen:"skills",name:"Skill 管理",icon:"ui.skills",kind:"page",group:"observe",
  Page:lazy(()=>import("../../screens/Skills")),
};
