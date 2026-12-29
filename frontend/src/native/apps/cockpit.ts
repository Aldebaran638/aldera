import {lazy} from "react";
import type {NativePageApp} from "../types";

export const cockpitApp:NativePageApp={
  screen:"cockpit",name:"Cockpit",icon:"ui.cockpit",kind:"page",group:"work",
  Page:lazy(()=>import("../../screens/Cockpit")),
};
