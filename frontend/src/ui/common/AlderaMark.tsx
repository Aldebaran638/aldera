// Aldera's animated mark: a barless inverted A and tilted infinity loop rendered at device pixel ratio.
import {useEffect,useRef} from "react";
import {useTheme} from "../../theme/themeEngine";
import type {MotionState} from "../../theme/themeTypes";

export type AlderaPalette={iconBg:string;base:string;accent:string;spark:string;ghost:string};
export type AlderaMarkProps={state?:MotionState;size?:number;tiltDeg?:number;speed?:number;showPlate?:boolean;palette?:AlderaPalette;className?:string};

const dark:AlderaPalette={iconBg:"#10182b",base:"#e4ecff",accent:"#5c85ff",spark:"#38bdf8",ghost:"rgba(92,133,255,0.24)"};
const light:AlderaPalette={iconBg:"#e8eefc",base:"#1e3a8a",accent:"#1e40af",spark:"#0284c7",ghost:"rgba(30,64,175,0.20)"};
const black:AlderaPalette={iconBg:"#090a0c",base:"#f4f4f0",accent:"#a8b0bf",spark:"#f3c46c",ghost:"rgba(244,244,240,0.20)"};
const TAU=Math.PI*2;

/** Draw the Aldera mark with smooth state blending and reduced-motion support. */
export function AlderaMark({state="space",size=24,tiltDeg=-26,speed=1,showPlate=true,palette,className}:AlderaMarkProps){
  const canvas=useRef<HTMLCanvasElement>(null);
  const mode=useTheme(value=>value.mode);
  const active=useTheme(value=>value.active);
  const weights=useRef<Record<MotionState,number>>({space:1,loading:0,thinking:0,tool:0});
  const sim=useRef(0);
  const reduced=useRef(false);
  useEffect(()=>{
    const query=window.matchMedia("(prefers-reduced-motion: reduce)");
    const update=()=>{reduced.current=query.matches;};
    update();query.addEventListener("change",update);return()=>query.removeEventListener("change",update);
  },[]);
  useEffect(()=>{
    const element=canvas.current;if(!element)return;
    const context=element.getContext("2d");if(!context)return;
    const colors=palette??(active.tokens?.[mode]?{
      iconBg:active.tokens[mode]["--aldera-icon-bg"]??(mode==="light"?light.iconBg:dark.iconBg),
      base:active.tokens[mode]["--aldera-base"]??(mode==="light"?light.base:dark.base),
      accent:active.tokens[mode]["--accent"]??(mode==="light"?light.accent:dark.accent),
      spark:active.tokens[mode]["--pi-spark"]??(mode==="light"?light.spark:dark.spark),
      ghost:active.tokens[mode]["--aldera-ghost"]??(mode==="light"?light.ghost:dark.ghost),
    }:mode==="light"?light:dark);
    const ratio=window.devicePixelRatio||1;
    element.width=Math.max(1,Math.round(size*ratio));element.height=Math.max(1,Math.round(size*ratio));
    context.setTransform(ratio,0,0,ratio,0,0);
    let frame=0;let last=performance.now();
    const draw=(now:number)=>{
      const dt=Math.min(.05,(now-last)/1000);last=now;sim.current+=dt*speed;
      const k=reduced.current?1:1-Math.exp(-8.5*dt);
      for(const name of ["space","loading","thinking","tool"] as const)weights.current[name]+=(name===state?1:0-weights.current[name])*k;
      if(reduced.current)for(const name of ["space","loading","thinking","tool"] as const)weights.current[name]=name===state?1:0;
      context.clearRect(0,0,size,size);if(showPlate){context.fillStyle=colors.iconBg;context.beginPath();context.roundRect(size*.08,size*.08,size*.84,size*.84,size*.18);context.fill();}
      const unit=size/100;context.save();context.translate(size/2,size/2);context.scale(unit,unit);context.translate(-50,-49);
      context.lineCap="butt";context.lineJoin="miter";context.strokeStyle=colors.base;context.lineWidth=8.6;context.beginPath();context.moveTo(27,22);context.lineTo(50,78);context.lineTo(73,22);context.stroke();
      context.save();context.translate(50,49);context.rotate(tiltDeg*Math.PI/180);
      const infinity=()=>{context.beginPath();for(let i=0;i<=160;i++){const t=i/160*TAU,x=35*Math.cos(t),y=11.5*Math.sin(2*t);if(i===0)context.moveTo(x,y);else context.lineTo(x,y);}};
      context.lineCap="round";context.lineWidth=4.4;context.strokeStyle=colors.base;infinity();context.stroke();
      const loadingWeight=weights.current.loading;if(loadingWeight>.001&&!reduced.current){context.globalAlpha=loadingWeight;context.strokeStyle=colors.ghost;context.lineWidth=7;infinity();context.stroke();context.strokeStyle=colors.spark;context.lineWidth=4.4;context.setLineDash([8,42]);context.lineDashOffset=-sim.current*80;infinity();context.stroke();context.setLineDash([]);}
      context.restore();
      const thinkingWeight=weights.current.thinking;if(thinkingWeight>.001&&!reduced.current){context.save();context.globalAlpha=thinkingWeight;const gradient=context.createLinearGradient(128,0,-20,0);gradient.addColorStop(0,colors.base);gradient.addColorStop(.42,colors.accent);gradient.addColorStop(.55,colors.spark);gradient.addColorStop(1,colors.base);context.strokeStyle=gradient;context.lineWidth=4.4;context.save();context.translate(50,49);context.rotate(tiltDeg*Math.PI/180);infinity();context.stroke();context.restore();context.restore();}
      const toolWeight=weights.current.tool;if(toolWeight>.001&&!reduced.current){context.save();context.globalAlpha=toolWeight;const gradient=context.createLinearGradient(0,128,0,-20);gradient.addColorStop(0,colors.base);gradient.addColorStop(.42,colors.accent);gradient.addColorStop(.55,colors.spark);gradient.addColorStop(1,colors.base);context.strokeStyle=gradient;context.lineWidth=8.6;context.beginPath();context.moveTo(27,22);context.lineTo(50,78);context.lineTo(73,22);context.stroke();context.restore();}
      context.restore();if(!reduced.current)frame=requestAnimationFrame(draw);
    };
    frame=requestAnimationFrame(draw);return()=>cancelAnimationFrame(frame);
  },[active,mode,palette,size,showPlate,speed,state,tiltDeg]);
  return <canvas ref={canvas} className={className} width={size} height={size} role="img" aria-label="Aldera"/>;
}
