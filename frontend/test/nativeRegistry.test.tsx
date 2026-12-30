import {expect,test} from "vitest";
import {GROUP_TITLES,isNativePageScreen,nativeApps} from "../src/native/registry";

test("native app registrations are separate from the shell and keep their order/groups",()=>{
  expect(nativeApps.map(app=>[app.screen,app.group])).toEqual([
    ["lab","work"],["qwen","observe"],["prompts","observe"],
    ["skills","observe"],["network","ops"],["requests","observe"],["feedback","observe"],["container","work"],
  ]);
  expect(GROUP_TITLES).toEqual({work:"工作台",observe:"能力与观测",ops:"运维与系统"});
});

test("page screen lookup follows registrations and leaves legacy unmounted screens out",()=>{
  for(const screen of ["lab","qwen","prompts","skills","network","requests","feedback"]) expect(isNativePageScreen(screen)).toBe(true);
  expect(isNativePageScreen("cockpit")).toBe(false);
  expect(isNativePageScreen("container")).toBe(false);
  expect(isNativePageScreen("opencode-go")).toBe(false);
  expect(isNativePageScreen("home")).toBe(false);
});
