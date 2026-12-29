import {lazy} from "react";
import type {NativePageApp} from "../types";

export const feedbackApp:NativePageApp={
  screen:"feedback",name:"工具反馈",icon:"ui.feedback",kind:"page",group:"observe",
  Page:lazy(()=>import("../../screens/Feedback")),
};
