// 默认皮肤的谐波色板：暗/浅两套 LOW→MAX 语义色与相邻档位线性插值。
import {expect,test} from "vitest";
import {mixColors,paletteRgb,paletteSolid} from "../src/features/composer/thinkPalette";

test("暗色与浅色色板从 LOW 到 MAX 依次变化并能连续插值",()=>{
  expect(paletteSolid(0,"dark")).toBe("rgb(56, 189, 248)");
  expect(paletteSolid(4,"dark")).toBe("rgb(251, 113, 133)");
  expect(paletteSolid(0,"light")).toBe("rgb(2, 132, 199)");
  expect(paletteSolid(4,"light")).toBe("rgb(225, 29, 72)");
  const mid=paletteRgb(1.5,"dark");
  expect({r:mid.r,g:mid.g,b:mid.b}).toEqual({r:103,g:140,b:252});
  expect(mixColors("rgb(1, 2, 3)","rgb(3, 4, 5)",0.5)).toBe("rgb(2 3 4)");
});
