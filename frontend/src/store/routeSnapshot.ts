// 路由级轻量快照：按 routeKey 记住主滚动位置与页面内筛选/Tab 状态，返回时不白屏。
import {useState} from "react";
import {parseRoute,routeHash,type Route} from "../domain/sessionRouter";

interface RouteSnapshot {
  scroll: Record<string, number>;
  ui: Record<string, unknown>;
}

const snapshots = new Map<string, RouteSnapshot>();

/** Test helper: drop every cached route snapshot. */
export function resetRouteSnapshots(){
  snapshots.clear();
}

function ensure(key:string){
  const existing=snapshots.get(key);
  if(existing)return existing;
  const fresh:RouteSnapshot={scroll:{},ui:{}};
  snapshots.set(key,fresh);
  return fresh;
}

export function routeKeyOf(route:Route){
  return routeHash(route);
}

function selectorOf(element:HTMLElement){
  const tag=element.tagName.toLowerCase();
  if(element.id)return `${tag}#${element.id}`;
  const classes=Array.from(element.classList).filter(name=>name!=="read-width"&&name!=="page-stage");
  return classes.length?`${tag}.${classes.join(".")}`:undefined;
}

/** Save the current screen's main scroll offsets under its route key. */
export function captureRouteScroll(route:Route|undefined){
  if(!route||typeof document==="undefined")return;
  const snapshot=ensure(routeKeyOf(route));
  for(const element of document.querySelectorAll<HTMLElement>("main, .page, .page-scroll")){
    const selector=selectorOf(element);
    if(!selector)continue;
    if(element.scrollTop>0)snapshot.scroll[selector]=element.scrollTop;
    else delete snapshot.scroll[selector];
  }
}

/** Restore scroll offsets after the new screen renders and its content grows enough. */
export function restoreRouteScroll(route:Route|undefined){
  if(!route||typeof document==="undefined")return;
  const snapshot=snapshots.get(routeKeyOf(route));
  if(!snapshot||!Object.keys(snapshot.scroll).length)return;
  const apply=()=>{
    let done=true;
    for(const [selector,top] of Object.entries(snapshot.scroll)){
      const element=document.querySelector<HTMLElement>(selector);
      if(!element){done=false;continue;}
      if(element.scrollTop!==top)element.scrollTop=top;
      if(element.scrollTop!==top)done=false;
    }
    return done;
  };
  let frame=0;
  let stopped=false;
  const interacts=()=>stop();
  const stop=()=>{
    if(stopped)return;
    stopped=true;
    observer?.disconnect();
    if(frame&&typeof cancelAnimationFrame==="function")cancelAnimationFrame(frame);
    for(const event of ["touchstart","wheel","pointerdown"] as const)
      window.removeEventListener(event,interacts);
  };
  const observer=typeof ResizeObserver==="undefined"?undefined:new ResizeObserver(()=>{
    if(apply())stop();
  });
  for(const event of ["touchstart","wheel","pointerdown"] as const)
    window.addEventListener(event,interacts,{passive:true,once:true});
  for(const selector of Object.keys(snapshot.scroll)){
    const element=document.querySelector<HTMLElement>(selector);
    if(element)observer?.observe(element);
  }
  let frames=0;
  const tick=()=>{
    frame=0;
    if(stopped||apply()){stop();return;}
    frames+=1;
    if(frames<90)frame=requestAnimationFrame(tick);else stop();
  };
  if(typeof requestAnimationFrame==="function")frame=requestAnimationFrame(tick);
  else setTimeout(tick,0);
}

/** Read a page-owned filter/tab value by name for the current route. */
export function readRouteState<T>(key:string,name:string):T|undefined{
  return snapshots.get(key)?.ui[name] as T|undefined;
}

/** Persist a page-owned filter/tab value for the current route. */
export function writeRouteState(key:string,name:string,value:unknown){
  ensure(key).ui[name]=value;
}

export function useRouteState<T>(name:string,initial:T):[T,(value:T)=>void]{
  const key=()=>routeKeyOf(parseRoute(new URL(location.href))??{screen:"home"});
  const [value,setValue]=useState<T>(()=>readRouteState<T>(key(),name)??initial);
  const update=(next:T)=>{setValue(next);writeRouteState(key(),name,next);};
  return [value,update];
}
