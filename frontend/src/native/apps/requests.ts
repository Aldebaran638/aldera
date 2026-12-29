import {lazy} from "react";
import type {NativePageApp} from "../types";

export const requestsApp:NativePageApp={
  screen:"requests",name:"请求检查",icon:"ui.requests",kind:"page",group:"observe",
  Page:lazy(()=>import("../../screens/RequestInspect")),
};
