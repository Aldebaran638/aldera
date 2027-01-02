// 思考强度调节盘：点击刻度真的发出档位，且只显示当前模型支持的档。
import {cleanup,fireEvent,render,screen} from "@testing-library/react";
import {afterEach,expect,test,vi} from "vitest";
import {Effort,ThinkPicker,clampLevel,permittedLevels} from "../src/features/composer/ThinkPicker";
import {send} from "../src/store/runtime";
import {DEFAULT_THEME} from "../src/theme/defaultTheme";

vi.mock("../src/store/runtime",()=>({send:vi.fn(()=>true)}));

// Cockpit 的真实映射：off 不支持，minimal 与 low 都落到上游的 low。
const cockpit={provider:"Cockpit-GPT",id:"gpt-6.3-astra",name:"Astra",reasoning:true,
  thinkingLevelMap:{off:null,minimal:"low",low:"low",medium:"medium",high:"high",xhigh:"xhigh",max:"max"}};
afterEach(()=>{cleanup();vi.clearAllMocks();});

test("每个刻度的点击都按档位名提交",()=>{
  render(<ThinkPicker level="medium" model={cockpit} close={()=>{}}/>);
  for (const [label,level] of [["低","low"],["中","medium"],["高","high"],["极高","xhigh"],["最大","max"]] as const) {
    fireEvent.click(screen.getByRole("button",{name:label}));
    expect(send).toHaveBeenCalledWith({type:"thinking",level});
  }
  expect(screen.queryByRole("button",{name:"关闭"})).toBeNull();
  expect(screen.queryByRole("button",{name:"极低"})).toBeNull();
  expect(permittedLevels(cockpit)).toEqual(["low","medium","high","xhigh","max"]);
  expect(clampLevel("minimal",cockpit)).toBe("low");
  expect(clampLevel("off",cockpit)).toBe("low");
});

test("切换模型时按映射而非相邻刻度选择，隐式同名档也优先",()=>{
  const model={...cockpit,thinkingLevelMap:{off:null,minimal:"high",xhigh:"low",max:"custom"}};
  expect(permittedLevels(model)).toEqual(["low","medium","high","max"]);
  expect(clampLevel("off",model)).toBe("high");
  expect(clampLevel("xhigh",model)).toBe("low");
});

test("模型不支持的档位不出现",()=>{
  render(<ThinkPicker level="high" model={{...cockpit,reasoning:true,thinkingLevelMap:{low:null,minimal:null,medium:null}}} close={()=>{}}/>);
  expect(screen.queryByRole("button",{name:"低"})).toBeNull();
  expect(screen.queryByRole("button",{name:"中"})).toBeNull();
  expect(screen.getByRole("button",{name:"高"})).toBeTruthy();
});

// 轨宽 222、两端节点内缩 11px：pos 的 0..4 映射到 clientX 11..211。
function mockTrackRect(track:Element){
  vi.spyOn(track,"getBoundingClientRect").mockReturnValue({x:0,y:0,left:0,top:0,right:222,bottom:40,width:222,height:40,toJSON:()=>({})} as DOMRect);
  return track;
}

// #32: only a drag should turn off the rail's CSS transitions.
test("轻点轨道不关闭过渡，位移达到四像素才跟手",()=>{
  render(<ThinkPicker level="medium" model={cockpit} close={()=>{}}/>);
  const rail=mockTrackRect(screen.getByRole("slider"));
  fireEvent.pointerDown(rail,{pointerId:1,clientX:211});
  fireEvent.pointerMove(rail,{pointerId:1,clientX:208});
  expect(rail.classList.contains("dragging")).toBe(false);
  expect(rail.getAttribute("aria-valuenow")).toBe("1");
  fireEvent.pointerUp(rail,{pointerId:1,clientX:208});
  expect(send).toHaveBeenCalledWith({type:"thinking",level:"max"});
  fireEvent.pointerDown(rail,{pointerId:2,clientX:111});
  fireEvent.pointerMove(rail,{pointerId:2,clientX:115});
  expect(rail.classList.contains("dragging")).toBe(true);
  fireEvent.pointerCancel(rail,{pointerId:2});
  expect(rail.classList.contains("dragging")).toBe(false);
});

test("拖动滑轨松手时磁吸提交落到的档位，拖动中不发",()=>{
  render(<ThinkPicker level="medium" model={cockpit} close={()=>{}}/>);
  const track=mockTrackRect(screen.getByRole("slider",{name:"思考强度"}));
  fireEvent.pointerDown(track,{pointerId:7,pointerType:"touch",clientX:111});
  expect(send).not.toHaveBeenCalled();
  fireEvent.pointerMove(track,{pointerId:7,clientX:161});
  expect(send).not.toHaveBeenCalled();
  expect(screen.getByRole("button",{name:"极高"}).getAttribute("aria-pressed")).toBe("true");
  fireEvent.pointerUp(track,{pointerId:7,clientX:161});
  expect(send).toHaveBeenCalledWith({type:"thinking",level:"xhigh"});
});

test("拖动取消不提交并回到当前档位",()=>{
  render(<ThinkPicker level="medium" model={cockpit} close={()=>{}}/>);
  const track=mockTrackRect(screen.getByRole("slider",{name:"思考强度"}));
  fireEvent.pointerDown(track,{pointerId:3,pointerType:"touch",clientX:211});
  fireEvent.pointerMove(track,{pointerId:3,clientX:211});
  fireEvent.pointerCancel(track,{pointerId:3});
  expect(send).not.toHaveBeenCalled();
  expect(track.getAttribute("aria-valuenow")).toBe("1");
});

test("浮层无标题与中文档位字，仅英文短码",()=>{
  const {container}=render(<ThinkPicker level="medium" model={cockpit} close={()=>{}}/>);
  expect(container.textContent).not.toContain("思考强度 ·");
  expect(screen.getByRole("button",{name:"低"}).textContent).toBe("LOW");
  expect(screen.getByRole("button",{name:"中"}).textContent).toBe("MED");
  expect(screen.getByRole("button",{name:"高"}).textContent).toBe("HIGH");
  expect(screen.getByRole("button",{name:"极高"}).textContent).toBe("XH");
  expect(screen.getByRole("button",{name:"最大"}).textContent).toBe("MAX");
  expect(container.querySelector(".think-track")).not.toBeNull();
  expect(container.querySelector("input[type=range]")).toBeNull();
});

test("键盘方向键移动档位并提交",()=>{
  render(<ThinkPicker level="medium" model={cockpit} close={()=>{}}/>);
  fireEvent.keyDown(screen.getByRole("slider",{name:"思考强度"}),{key:"ArrowRight"});
  expect(send).toHaveBeenCalledWith({type:"thinking",level:"high"});
});

test("电池图标按连续档位交叉淡入并随色相插值",()=>{
  const {container}=render(<Effort level="low" tierFloat={2.5}/>);
  const glyphs=[...container.querySelectorAll(".effort-glyph")].map(el=>(el as HTMLElement).style.opacity);
  expect(glyphs).toEqual(["0","0","0.5","0.5","0","0","0"]);
  const effort=container.querySelector(".effort") as HTMLElement;
  expect(effort.style.color).toBe("");
  expect(effort.style.getPropertyValue("--effort-color")).toContain("rgb(108");
});

test("默认电池外壳保持 currentColor，动态色只进入电芯",()=>{
  const {container}=render(<Effort level="max" tierFloat={6}/>);
  const effort=container.querySelector(".effort") as HTMLElement;
  expect(effort.style.color).toBe("");
  expect(effort.style.getPropertyValue("--effort-color")).toBe("rgb(239 68 68)");
  expect(container.querySelector(".effort svg")?.getAttribute("stroke")).toBe("currentColor");
  const max=DEFAULT_THEME.icons.effort[6]!;
  expect(max).toContain('fill="var(--effort-color)"');
  expect(max).not.toMatch(/<rect[^>]*fill="currentColor"[^>]*opacity="1"/);
  // 电芯是填充 bars（不再用 currentColor 描边）；右上电池帽与满档外框仍跟随 currentColor。
  expect(max).toContain('width="1.6" height="3.6" rx="0.8" fill="currentColor"');
  expect(max).toContain('width="20.2" height="14.8" rx="4.4" fill="none" stroke="currentColor"');
});