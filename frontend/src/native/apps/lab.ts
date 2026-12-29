import {lazy} from "react";
import type {NativePageApp} from "../types";

export const labApp:NativePageApp={
  screen:"lab",name:"AI 实验室",icon:"ui.lab",kind:"page",group:"work",
  Page:lazy(()=>import("../../screens/Lab")),
};
