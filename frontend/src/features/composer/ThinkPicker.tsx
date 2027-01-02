// 思考强度调节：触发钮是电池图标，浮层是锚在它上方的一条精刻度轨。
// 拖动是连续值（Pointer Capture 跟手、色相随进度插值），松手才弹性磁吸到离散档位并提交。
import {useEffect,useMemo,useRef,useState,type CSSProperties,type PointerEvent as ReactPointerEvent} from "react";
import type {Model} from "../../domain/protocol";
import {send} from "../../store/runtime";
import {useChatStore} from "../../store/stores";
import {PullUpTray} from "../../ui/overlays/PullUpTray";
import {useTheme} from "../../theme/themeEngine";
import {DEFAULT_THEME} from "../../theme/defaultTheme";
import {Glyph} from "../../ui/common/Icon";
const levels=["off","minimal","low","medium","high","xhigh","max"];
const labels=["关闭","极低","低","中","高","极高","最大"];
const codes=["OFF","MIN","LOW","MED","HIGH","XH","MAX"];
const widths=[1.6,1.8,2,2.4,2.8,3.2,3.6];
const fallbackColors=["#94a3b8","#60a5fa","#34d399","#a3e635","#facc15","#fb923c","#ef4444"];
const tier=(level:string)=>Math.max(0,levels.indexOf(level));
export const thinkLabel=(level:string)=>labels[tier(level)]??"关闭";
const thinkCode=(level:string)=>codes[tier(level)]??level.toUpperCase();
// 只有明确写了 reasoning:false 才砍到只剩"关闭"。本地/自定义 provider 的模型经常
// 没有 reasoning 字段，缺字段不等于不能思考（按 pi 的型号元数据推导会误判）。
// thinkingLevelMap 里为 null 的档位不支持；xhigh/max 必须显式映射才出现。
function supportedLevels(model?:Model|null){
  if(model?.reasoning===false)return ["off"];
  return levels.filter(value=>{
    const mapped=model?.thinkingLevelMap?.[value];
    if(mapped===null)return false;
    if(value==="xhigh"||value==="max")return mapped!==undefined;
    return true;
  });
}
// 同一请求值只展示一次，优先同名档；供应商自定义值保留第一个可发送的 Pi 档位。
function representatives(supported:string[],model?:Model|null){
  const byEffort=new Map<unknown,string>();
  for(const level of supported){
    const effort=model?.thinkingLevelMap?.[level]??level;
    if(!byEffort.has(effort)||effort===level)byEffort.set(effort,level);
  }
  return byEffort;
}
export function permittedLevels(model?:Model|null){
  const supported=supportedLevels(model);
  const selected=new Set(representatives(supported,model).values());
  return supported.filter(level=>selected.has(level));
}
// 先按 Pi 的顺序在原始档位中夹取，再按实际请求值还原显示档位。
export function clampLevel(level:string,model?:Model|null){
  const supported=supportedLevels(model);
  const index=levels.indexOf(level);
  const chosen=supported.find(value=>levels.indexOf(value)>=index)??supported.at(-1);
  if(!chosen)return "off";
  return representatives(supported,model).get(model?.thinkingLevelMap?.[chosen]??chosen)??chosen;
}

/** One level's semantic colour: theme effortColors first, then the --effort-N token, then the token palette. */
function effortColor(colors:string[]|undefined,index:number):string{
  const themed=colors?.[index]?.trim();
  if(themed)return themed;
  const token=typeof document==="undefined"?"":getComputedStyle(document.documentElement).getPropertyValue(`--effort-${index}`).trim();
  return token||fallbackColors[index]||fallbackColors[0]!;
}
function parseColor(value:string):[number,number,number]|null{
  const text=value.trim();
  const hex=/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text);
  if(hex){
    const raw=hex[1]!;
    const full=raw.length===3?raw.split("").map(char=>char+char).join(""):raw;
    const num=parseInt(full,16);
    return [num>>16&255,num>>8&255,num&255];
  }
  const rgb=/^rgba?\((\d+)[,\s]+(\d+)[,\s]+(\d+)/.exec(text);
  return rgb?[Number(rgb[1]!),Number(rgb[2]!),Number(rgb[3]!)]:null;
}
/** Linear RGB mix between two level colours; unparseable colours stay at the near stop. */
export function mixColors(near:string,far:string,at:number):string{
  const a=parseColor(near),b=parseColor(far);
  if(!a||!b)return near;
  const mixed=a.map((value,index)=>Math.round(value+(b[index]!-value)*at));
  return `rgb(${mixed[0]} ${mixed[1]} ${mixed[2]})`;
}

export function Effort({level,tierFloat}:{level:string;tierFloat?:number}){
  const icons=useTheme(s=>s.active.icons);
  const active=tier(level);
  const clamped=tierFloat===undefined?active:Math.max(0,Math.min(levels.length-1,tierFloat));
  const lo=Math.floor(clamped),hi=Math.min(levels.length-1,lo+1);
  const color=mixColors(effortColor(icons?.effortColors,lo),effortColor(icons?.effortColors,hi),clamped-lo);
  return <span className="effort" style={{"--effort-color":color} as CSSProperties}>{levels.map((value,index)=>{
    const markup=icons?.effort?.[index]??DEFAULT_THEME.icons.effort[index]??"";
    const stroke=icons?.effortWidths?.[index]??widths[index];
    if(tierFloat===undefined)return <Glyph key={value} markup={markup} stroke={stroke} className={active===index?"ic on":"ic"}/>;
    // 拖动时按连续档位交叉淡入相邻两格电池，松手后回到离散档位原样。
    const opacity=Math.max(0,Math.min(1,1-Math.abs(clamped-index)));
    return <span key={value} className="effort-glyph" style={{opacity}} aria-hidden="true"><Glyph markup={markup} stroke={stroke} className="ic"/></span>;
  })}</span>;
}

/** The precision rail: continuous drag with colour interpolation, elastic snap on release. */
function SliderThink({permitted,current,actualIndex,commit,colors,onPreview,onPreviewTier}:{
  permitted:string[];current:string;actualIndex:number;commit:(index:number)=>void;colors:string[];
  onPreview?:(level:string|undefined)=>void;onPreviewTier?:(tierFloat:number|undefined)=>void;
}){
  const count=permitted.length;
  const [pos,setPos]=useState(actualIndex);
  const [dragging,setDragging]=useState(false);
  const track=useRef<HTMLDivElement>(null);
  const pointer=useRef<{id:number;start:number}|undefined>(undefined);
  const previewRef=useRef(onPreviewTier);previewRef.current=onPreviewTier;
  const nearestRef=useRef(onPreview);nearestRef.current=onPreview;
  // 外部档位变化（服务端广播/切模型）时平滑对齐；拖动中不抢。
  useEffect(()=>{if(!dragging)setPos(actualIndex);},[actualIndex,dragging]);
  useEffect(()=>()=>previewRef.current?.(undefined),[]);
  const at=(value:number)=>Math.max(0,Math.min(count-1,value));
  const spanAt=(value:number)=>{const i=Math.min(count-2,Math.max(0,Math.floor(value)));return {i,f:value-i};};
  const colorAt=(value:number)=>{
    if(count<2)return colors[0]??fallbackColors[0]!;
    const {i,f}=spanAt(value);
    return mixColors(colors[i]??fallbackColors[0]!,colors[i+1]??colors[i]??fallbackColors[0]!,f);
  };
  const tierAt=(value:number)=>{
    if(count<2)return tier(permitted[0]??"off");
    const {i,f}=spanAt(value);
    return tier(permitted[i]!)+(tier(permitted[i+1]!)-tier(permitted[i]!))*f;
  };
  const position=(clientX:number)=>{
    const el=track.current;if(!el||count<2)return;
    const rect=el.getBoundingClientRect();
    const span=rect.width-22;
    if(span<=0)return;
    return at((clientX-rect.left-11)/span*(count-1));
  };
  const onMove=(event:ReactPointerEvent<HTMLDivElement>)=>{
    const held=pointer.current;
    if(!held||held.id!==event.pointerId||(!dragging&&Math.abs(event.clientX-held.start)<4))return;
    const next=position(event.clientX);if(next===undefined)return;
    setDragging(true);
    setPos(next);
    nearestRef.current?.(permitted[Math.round(next)]);
    previewRef.current?.(tierAt(next));
  };
  const finish=(event:ReactPointerEvent<HTMLDivElement>,apply:boolean)=>{
    if(!pointer.current||pointer.current.id!==event.pointerId)return;
    pointer.current=undefined;
    setDragging(false);
    nearestRef.current?.(undefined);
    previewRef.current?.(undefined);
    if(!apply){setPos(actualIndex);return;}
    const target=Math.round(position(event.clientX)??pos);
    setPos(target);
    commit(target);
  };
  const pick=(index:number)=>{
    const target=at(index);
    setPos(target);
    nearestRef.current?.(undefined);
    previewRef.current?.(undefined);
    commit(target);
  };
  const onDown=(event:ReactPointerEvent<HTMLDivElement>)=>{
    if(count<2||(event.pointerType==="mouse"&&event.button!==0))return;
    if(pointer.current)return;
    pointer.current={id:event.pointerId,start:event.clientX};
    try{event.currentTarget.setPointerCapture(event.pointerId);}catch{/* 已结束的指针。 */}
  };
  const onKey=(event:{key:string;preventDefault():void})=>{
    const moves:Record<string,number>={ArrowRight:1,ArrowUp:1,ArrowDown:-1,ArrowLeft:-1};
    let target:number|undefined;
    if(event.key==="Home")target=0;
    else if(event.key==="End")target=count-1;
    else if(moves[event.key]!==undefined)target=at(actualIndex+moves[event.key]!);
    if(target===undefined)return;
    event.preventDefault();
    pick(target);
  };
  const fraction=count>1?pos/(count-1):0;
  const left=`calc(${fraction*100}% + ${11-22*fraction}px)`;
  const activeIndex=Math.max(0,permitted.indexOf(current));
  return <div className="think-slider">
    {count>1&&<div ref={track} className={`think-track${dragging?" dragging":""}`} role="slider" tabIndex={0}
      aria-label="思考强度" aria-valuemin={0} aria-valuemax={count-1} aria-valuenow={Math.round(pos)}
      aria-valuetext={thinkLabel(permitted[Math.round(pos)]??current)} style={{"--think-color":colorAt(pos)} as CSSProperties}
      onPointerDown={onDown} onPointerMove={onMove} onPointerUp={e=>finish(e,true)} onPointerCancel={e=>finish(e,false)} onLostPointerCapture={e=>finish(e,false)} onKeyDown={onKey}>
      <span className="think-rail"/>
      <span className="think-fill" style={{width:`calc(${fraction*100}% - ${22*fraction}px)`}}/>
      {permitted.map((value,index)=>{
        const node=count>1?index/(count-1):0.5;
        return <span key={value} className={`think-node${index===activeIndex?" on":""}`} style={{left:`calc(${node*100}% + ${11-22*node}px)`,"--node-color":colors[index]??fallbackColors[0]} as CSSProperties}/>;
      })}
      <span className="think-thumb" style={{left}}/>
    </div>}
    <div className="think-codes">{permitted.map((value,index)=>{
      const node=count>1?index/(count-1):0.5;
      return <button type="button" key={value} className={`think-code${index===activeIndex?" on":""}`}
        style={{left:`calc(${node*100}% + ${11-22*node}px)`,"--level-color":colors[index]??`var(--effort-${tier(value)})`} as CSSProperties}
        onClick={()=>pick(index)} aria-pressed={value===current} aria-label={thinkLabel(value)}>{thinkCode(value)}</button>;
    })}</div>
  </div>;
}

export function ThinkPicker({level,model,close,closing,onPreviewTier}:{level:string;model?:Model|null;close:()=>void;closing?:boolean;onPreviewTier?:(tierFloat:number|undefined)=>void}){
  const theme=useTheme(s=>s.active);
  const widget=theme.widgets?.thinkSelector??"slider";
  const permitted=permittedLevels(model);
  const [preview,setPreview]=useState<string>();
  const ref=useRef<HTMLDivElement>(null);
  // 乐观：先改本地，让点击立刻有反馈；发不出去就退回原值（服务端的 state 广播随后会覆盖成真值）
  const commit=(index:number)=>{
    const next=permitted[index];if(!next)return;
    setPreview(undefined);
    const before=useChatStore.getState().session;
    if(before&&before.thinkingLevel!==next)useChatStore.setState({session:{...before,thinkingLevel:next}});
    if(!send({type:"thinking",level:next})&&before)useChatStore.setState({session:before});
  };
  const customRef=useRef({permitted,level,close,commit});customRef.current={permitted,level,close,commit};
  const provider=model?.provider,modelId=model?.id;
  const handle=useRef<{update?(index:number):void;destroy?():void}|undefined>(undefined);
  // 小组件只在"换了实现/主题/模型"时重建。档位变化一律走 update() 平滑对齐：
  // 重建会清空容器、重置 canvas，连带把上方那一行推一下，就是切档时 #btn-refresh 闪跳的根因。
  useEffect(()=>{
    const element=ref.current;
    if(typeof widget!=="object"||!element)return;
    const latest=customRef.current;
    const result=widget.render({container:element,levels:latest.permitted,initialIndex:Math.max(0,latest.permitted.indexOf(latest.level)),
      colors:latest.permitted.map(value=>theme.icons?.effortColors?.[tier(value)]??getComputedStyle(document.documentElement).getPropertyValue(`--effort-${tier(value)}`).trim()),
      icons:latest.permitted.map(value=>theme.icons?.effort?.[tier(value)]??DEFAULT_THEME.icons.effort[tier(value)]??""),
      onPreview:index=>setPreview(customRef.current.permitted[index]),onCommit:index=>customRef.current.commit(index),onCancel:()=>customRef.current.close()});
    // 老插件只返回 cleanup 函数，新插件返回 {update, destroy}
    handle.current=typeof result==="function"?{destroy:result}:(result??undefined);
    return()=>{handle.current?.destroy?.();handle.current=undefined;element.replaceChildren();};
  },[widget,theme,provider,modelId]);
  // 服务端广播把档位改掉（或 pi 把 off 夹到 low）时只同步目标，不重建
  const levelIndex=permitted.indexOf(level);
  useEffect(()=>{if(levelIndex>=0)handle.current?.update?.(levelIndex);},[levelIndex,permitted.length]);
  const current=[preview,level].find(value=>value&&permitted.includes(value))??permitted[0]??"off";
  const actualIndex=Math.max(0,permitted.indexOf(current));
  const colors=useMemo(()=>permitted.map(value=>effortColor(theme.icons?.effortColors,tier(value))),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- tier list identity is the join below
    [theme.icons?.effortColors,permitted.join(",")]);
  return <PullUpTray className="ct-pop-think" id="think-pop" closing={closing} onClose={close} label="思考强度面板">
    <div className="pop-body">{typeof widget==="object"?<div ref={ref}/>:<div className={`think-widget think-${widget}`}>
      {widget==="slider"?<SliderThink permitted={permitted} current={current} actualIndex={actualIndex} commit={commit} colors={colors} onPreview={setPreview} onPreviewTier={onPreviewTier}/>:<div className="think-stops">{permitted.map((value,index)=><button type="button" className="tsl-stop" key={value} style={{"--level-color":theme.icons?.effortColors?.[tier(value)]??`var(--effort-${tier(value)})`,"--level-height":`${8+index*3}px`} as CSSProperties}
        onClick={()=>commit(index)} aria-pressed={value===current} aria-label={thinkLabel(value)}><i/><span>{thinkLabel(value)}</span></button>)}</div>}
    </div>}</div>
  </PullUpTray>;
}
