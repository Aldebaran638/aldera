import {cleanup,fireEvent,render} from "@testing-library/react";
import {afterEach,expect,test,vi} from "vitest";
import {ScrollArea} from "../src/components/layout/ScrollArea";
import {captureRouteScroll,restoreRouteScroll} from "../src/store/routeSnapshot";

afterEach(cleanup);

test("悬浮滑块按分数像素盒高收在容器内，不被底部裁掉",()=>{
  const {container}=render(<ScrollArea><div className="content">内容</div></ScrollArea>);
  const viewport=container.querySelector<HTMLElement>(".scroll-viewport")!;
  Object.defineProperties(viewport,{
    clientHeight:{configurable:true,value:567},
    scrollHeight:{configurable:true,value:614},
    scrollTop:{configurable:true,writable:true,value:47},
    getBoundingClientRect:{configurable:true,value:()=>({top:233.1875,bottom:800,left:0,right:280,width:280,height:566.8125,x:0,y:233.1875,toJSON(){}})},
  });
  fireEvent.scroll(viewport);
  const thumb=container.querySelector<HTMLElement>(".scroll-thumb")!;
  expect(thumb).toBeTruthy();
  const bottom=Number.parseFloat(thumb.style.bottom), height=Number.parseFloat(thumb.style.height);
  expect(bottom).toBeGreaterThanOrEqual(0);
  expect(bottom+height).toBeLessThanOrEqual(566.8125);
});

test("滚动位置选择器区分页面与同名侧栏视口",()=>{
  const main=document.createElement("main");
  main.className="page-stage";
  const scrollArea=document.createElement("div");
  scrollArea.className="scroll-area page-stage";
  const page=document.createElement("div");
  page.className="scroll-viewport page-scroll";
  page.scrollTop=180;
  scrollArea.append(page);
  main.append(scrollArea);
  const sidebar=document.createElement("aside");
  sidebar.className="scroll-area sidebar-body";
  const side=document.createElement("div");
  side.className="scroll-viewport";
  side.scrollTop=0;
  sidebar.append(side);
  document.body.append(sidebar,main);
  const original=window.requestAnimationFrame;
  vi.stubGlobal("requestAnimationFrame",(callback:FrameRequestCallback)=>{callback(0);return 0;});
  try {
    const route={screen:"home"} as const;
    captureRouteScroll(route);
    page.scrollTop=0;
    restoreRouteScroll(route);
    expect(page.scrollTop).toBe(180);
    expect(side.scrollTop).toBe(0);
  } finally {
    vi.stubGlobal("requestAnimationFrame",original);
    sidebar.remove();main.remove();
  }
});
