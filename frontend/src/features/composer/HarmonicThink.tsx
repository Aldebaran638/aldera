// 默认皮肤的「谐波共振场」：双层神经谐波 Canvas、焦点光核、纯英文档位码与二阶阻尼弹簧点击手感。
import {useEffect,useLayoutEffect,useRef,useState,type CSSProperties,type KeyboardEvent as ReactKeyboardEvent,type PointerEvent as ReactPointerEvent} from "react";
import {useTheme} from "../../theme/themeEngine";
import {colorRgb,paletteRgb,type RgbColor} from "./thinkPalette";

export interface HarmonicThinkProps {
  permitted: string[];
  labels: string[];
  codes: string[];
  current: string;
  actualIndex: number;
  colors: string[];
  commit: (index: number) => void;
  onPreview: (level: string | undefined) => void;
  onPreviewTier?: (position: number | undefined) => void;
  active: boolean;
}
interface SpringState { pos: number; vel: number; target: number; dragging: boolean; phase: number; }

const clampIndex = (value: number, count: number) => Math.max(0, Math.min(Math.max(0, count - 1), value));

function stepSpring(state: SpringState, dt: number, count: number) {
  const stiffness = state.dragging ? 340 : 210;
  const damping = state.dragging ? 28 : 22;
  const acc = (state.target - state.pos) * stiffness - state.vel * damping;
  state.vel += acc * dt;
  state.pos += state.vel * dt;
  if (!state.dragging && Math.abs(state.target - state.pos) < 0.001 && Math.abs(state.vel) < 0.005) {
    state.pos = state.target;
    state.vel = 0;
  }
  const norm = count > 1 ? Math.max(0, Math.min(1, state.pos / (count - 1))) : 0;
  state.phase += dt * (2.2 + norm * 5.2);
}

function drawField(canvas: HTMLCanvasElement, stage: HTMLElement, position: number, col: RgbColor, phase: number, light: boolean, count: number) {
  if (!stage.getClientRects().length) return;
  const rect = stage.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.round(rect.width * dpr);
  const h = Math.round(rect.height * dpr);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.save();
  ctx.clearRect(0, 0, w, h);
  ctx.scale(dpr, dpr);
  const W = rect.width, H = rect.height, cy = H / 2;
  const norm = count > 1 ? Math.max(0, Math.min(1, position / (count - 1))) : 0;
  const focusX = ((position + 0.5) / Math.max(1, count)) * W;

  const grad = ctx.createRadialGradient(focusX, cy, 2, focusX, cy, 78);
  grad.addColorStop(0, `rgba(${col.r}, ${col.g}, ${col.b}, ${light ? 0.2 : 0.28})`);
  grad.addColorStop(1, `rgba(${col.r}, ${col.g}, ${col.b}, 0)`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  const freq = 1.6 + norm * 4.4;
  const ampBase = 3.2 + norm * 11.2;
  const layers = [
    { alpha: 0.28, width: 1.2, phaseShift: 1.15, ampMul: 0.68, freqMul: 1.35 },
    { alpha: 0.95, width: 2.0, phaseShift: 0, ampMul: 1.0, freqMul: 1.0 },
  ];
  for (const layer of layers) {
    ctx.beginPath();
    const steps = 96;
    for (let i = 0; i <= steps; i++) {
      const u = i / steps;
      const x = u * W;
      const edgeEnv = Math.sin(u * Math.PI);
      const dist = Math.abs(x - focusX) / (W * 0.34);
      const focusEnv = 0.28 + 0.72 * Math.exp(-dist * dist * 1.4);
      const y = cy + Math.sin(u * Math.PI * 2 * freq * layer.freqMul - phase + layer.phaseShift) * ampBase * layer.ampMul * edgeEnv * focusEnv;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = `rgba(${col.r}, ${col.g}, ${col.b}, ${layer.alpha})`;
    ctx.lineWidth = layer.width;
    ctx.lineCap = "round";
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(focusX, cy, 4.2, 0, Math.PI * 2);
  ctx.fillStyle = col.solid;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(focusX, cy, 8.5, 0, Math.PI * 2);
  ctx.strokeStyle = `rgba(${col.r}, ${col.g}, ${col.b}, 0.38)`;
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.restore();
}

export function HarmonicThink({permitted,labels,codes,current,actualIndex,colors,commit,onPreview,onPreviewTier,active}:HarmonicThinkProps){
  const light=useTheme(s=>s.mode)==="light";
  const count=permitted.length;
  const [dragging,setDragging]=useState(false);
  const card=useRef<HTMLDivElement>(null),stage=useRef<HTMLDivElement>(null),canvas=useRef<HTMLCanvasElement>(null);
  const spring=useRef<SpringState>({pos:clampIndex(actualIndex,count),vel:0,target:clampIndex(actualIndex,count),dragging:false,phase:0});
  const pointer=useRef<{id:number;startX:number;drag:boolean}|undefined>(undefined);
  const latest=useRef({permitted,colors,commit,onPreview,onPreviewTier,light,count});
  latest.current={permitted,colors,commit,onPreview,onPreviewTier,light,count};
  const reduced=()=>typeof window.matchMedia==="function"&&window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const colorAt=(position:number):RgbColor=>{
    const list=latest.current.colors;
    if(!list.length)return paletteRgb(0,latest.current.light?"light":"dark");
    if(list.length===1)return colorRgb(list[0]!);
    const clamped=Math.max(0,Math.min(list.length-1,position));
    const lo=Math.floor(clamped),hi=Math.min(list.length-1,lo+1),mix=clamped-lo;
    const a=colorRgb(list[lo]!),b=colorRgb(list[hi]!);
    const r=Math.round(a.r+(b.r-a.r)*mix),g=Math.round(a.g+(b.g-a.g)*mix),bl=Math.round(a.b+(b.b-a.b)*mix);
    return {r,g,b:bl,solid:`rgb(${r}, ${g}, ${bl})`};
  };
  const draw=()=>{
    const state=spring.current, col=colorAt(state.pos);
    card.current?.style.setProperty("--effort-color",col.solid);
    if(canvas.current&&stage.current)drawField(canvas.current,stage.current,clampIndex(state.pos,count),col,state.phase,latest.current.light,count);
  };
  const drawRef=useRef(draw);drawRef.current=draw;

  useLayoutEffect(()=>{drawRef.current();});
  useEffect(()=>{
    if(pointer.current)return;
    const state=spring.current;
    state.target=clampIndex(actualIndex,count);
    if(reduced()){state.pos=state.target;state.vel=0;}
    drawRef.current();
  },[actualIndex,count]);
  useEffect(()=>{
    if(!active)return;
    if(typeof requestAnimationFrame!=="function"||reduced()){
      spring.current.pos=spring.current.target;spring.current.vel=0;drawRef.current();return;
    }
    let id=0,last:number|undefined;
    const tick=(now:number)=>{
      const dt=last===undefined?1/60:Math.min(0.032,Math.max(0.001,(now-last)/1000));
      last=now;
      stepSpring(spring.current,dt,latest.current.count);
      drawRef.current();
      id=requestAnimationFrame(tick);
    };
    id=requestAnimationFrame(tick);
    return()=>cancelAnimationFrame(id);
  },[active]);
  useEffect(()=>()=>{latest.current.onPreview(undefined);latest.current.onPreviewTier?.(undefined);},[]);

  const posFromX=(clientX:number)=>{
    const el=stage.current;if(!el||count<2)return 0;
    const rect=el.getBoundingClientRect();if(rect.width<=0)return 0;
    const cell=rect.width/count;
    return Math.max(0,Math.min(count-1,(clientX-rect.left)/cell-0.5));
  };
  const normalized=(position:number)=>count>1?position/(count-1)*4:0;
  const settleNow=()=>{if(reduced()){const s=spring.current;s.pos=s.target;s.vel=0;}drawRef.current();};
  const clearPreview=()=>{latest.current.onPreview(undefined);latest.current.onPreviewTier?.(undefined);};
  const pick=(index:number)=>{
    const target=clampIndex(index,count);
    clearPreview();
    spring.current.target=target;
    settleNow();
    latest.current.commit(target);
  };
  const onDown=(event:ReactPointerEvent<HTMLDivElement>)=>{
    if(count<2||(event.pointerType==="mouse"&&event.button!==0)||pointer.current)return;
    pointer.current={id:event.pointerId,startX:event.clientX,drag:false};
    try{event.currentTarget.setPointerCapture(event.pointerId);}catch{/* 已结束的指针。 */}
    spring.current.dragging=false;
    spring.current.target=Math.round(posFromX(event.clientX));
    settleNow();
  };
  const onMove=(event:ReactPointerEvent<HTMLDivElement>)=>{
    const held=pointer.current;if(!held||held.id!==event.pointerId)return;
    const state=spring.current;
    if(!held.drag){
      if(Math.abs(event.clientX-held.startX)<4)return;
      held.drag=true;state.dragging=true;setDragging(true);
    }
    state.target=posFromX(event.clientX);
    const nearest=clampIndex(Math.round(state.target),count);
    latest.current.onPreview(latest.current.permitted[nearest]);
    latest.current.onPreviewTier?.(normalized(state.target));
    settleNow();
  };
  const finish=(event:ReactPointerEvent<HTMLDivElement>,apply:boolean)=>{
    const held=pointer.current;if(!held||held.id!==event.pointerId)return;
    pointer.current=undefined;
    const state=spring.current;
    state.dragging=false;setDragging(false);
    clearPreview();
    if(!apply){state.target=clampIndex(actualIndex,count);settleNow();return;}
    const snapped=clampIndex(Math.round(state.target),count);
    state.target=snapped;
    settleNow();
    latest.current.commit(snapped);
  };
  const onKey=(event:ReactKeyboardEvent<HTMLDivElement>)=>{
    if(count<2)return;
    const moves:Record<string,number>={ArrowRight:1,ArrowUp:1,ArrowDown:-1,ArrowLeft:-1};
    let target:number|undefined;
    if(event.key==="Home")target=0;
    else if(event.key==="End")target=count-1;
    else if(moves[event.key]!==undefined)target=clampIndex(actualIndex+moves[event.key]!,count);
    if(target===undefined)return;
    event.preventDefault();
    pick(target);
  };
  const activeIndex=Math.max(0,permitted.indexOf(current));
  return <div ref={card} className="harmonic-card">
    <div ref={stage} className={`harmonic-stage${dragging?" dragging":""}${count<2?" locked":""}`} role="slider" tabIndex={0}
      aria-label="思考强度" aria-valuemin={0} aria-valuemax={Math.max(0,count-1)} aria-valuenow={activeIndex}
      aria-valuetext={labels[activeIndex]??current} aria-disabled={count<2?"true":undefined}
      onPointerDown={onDown} onPointerMove={onMove} onPointerUp={e=>finish(e,true)} onPointerCancel={e=>finish(e,false)} onLostPointerCapture={e=>finish(e,false)} onKeyDown={onKey}>
      <canvas ref={canvas} className="harmonic-canvas" aria-hidden="true"/>
    </div>
    <div className="harmonic-nodes" style={{"--harmonic-count":String(Math.max(1,count))} as CSSProperties}>
      {permitted.map((value,index)=><button type="button" key={value} className={`node-btn${index===activeIndex?" is-active":""}`}
        aria-pressed={value===current} aria-label={labels[index]??value} onClick={()=>pick(index)}>{codes[index]??value}</button>)}
    </div>
  </div>;
}
