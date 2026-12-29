import {lazy} from "react";
import type {NativePageApp} from "../types";

export const networkApp:NativePageApp={
  screen:"network",name:"网络规则",icon:"ui.network",kind:"page",group:"ops",
  Page:lazy(()=>import("../../screens/NetworkRules")),
};
