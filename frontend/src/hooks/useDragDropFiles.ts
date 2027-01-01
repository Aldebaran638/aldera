import {useEffect,useRef,useState} from "react";
import type {Attachment} from "../domain/protocol";
import {isVideoFile} from "../domain/media";

// Grab a small first-frame JPEG before upload so the message shows a cover and never loads the video itself.
async function posterOf(file:File):Promise<string|undefined>{
  if(typeof document==="undefined"||typeof URL.createObjectURL!=="function")return;
  const url=URL.createObjectURL(file);
  const video=document.createElement("video");
  video.muted=true;video.playsInline=true;video.preload="metadata";video.src=url;
  try{
    await new Promise<void>((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error("poster timeout")),3500);
      video.onloadeddata=()=>{clearTimeout(timer);resolve();};
      video.onerror=()=>{clearTimeout(timer);reject(new Error("poster failed"));};
    });
    const at=Math.min(0.2,(Number.isFinite(video.duration)?video.duration:0)/10);
    if(at>0){video.currentTime=at;await new Promise<void>(resolve=>{const timer=setTimeout(resolve,800);video.onseeked=()=>{clearTimeout(timer);resolve();};});}
    const width=video.videoWidth,height=video.videoHeight;if(!width||!height)return;
    const scale=Math.min(1,480/width),canvas=document.createElement("canvas");
    canvas.width=Math.round(width*scale);canvas.height=Math.round(height*scale);
    const context=canvas.getContext("2d");if(!context)return;
    context.drawImage(video,0,0,canvas.width,canvas.height);
    return canvas.toDataURL("image/jpeg",0.72);
  }catch{return;}finally{URL.revokeObjectURL(url);video.removeAttribute("src");video.load?.();}
}
async function read(file:File):Promise<Attachment> {
  const isVideo=isVideoFile(file.name,file.type);
  const poster=isVideo?await posterOf(file):undefined;
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();reader.onerror=()=>reject(reader.error);
    const isImage=/^image\/(png|jpeg|gif|webp|bm[p]|avif)$/i.test(file.type);
    reader.onload=()=>resolve({name:file.name||"attachment",data:String(reader.result).split(",")[1]??"",mime:file.type||"application/octet-stream",isImage,...(isVideo?{isVideo:true}:{}),...(poster?{poster}:{})});
    reader.readAsDataURL(file);
  });
}
export async function encodeAttachments(files:File[],report:(message:string)=>void=()=>{}){
  const output:Attachment[]=[];
  for(const file of files){
    const video=isVideoFile(file.name,file.type), max=video?60*1024*1024:12*1024*1024;
    if(file.size>max){report(`${video?"视频":"文件"}过大：${file.name}`);continue;}
    try{output.push(await read(file));}catch{report(`读取失败：${file.name}`);}
  }
  return output;
}
export function useDragDropFiles(add:(files:File[])=>void){
  const [dragging,setDragging]=useState(false),depth=useRef(0);
  useEffect(()=>{
    const files=(event:DragEvent)=>event.dataTransfer?.types.includes("Files");
    const enter=(event:DragEvent)=>{if(files(event)){event.preventDefault();depth.current++;setDragging(true);}};
    const over=(event:DragEvent)=>{if(files(event))event.preventDefault();};
    const leave=(event:DragEvent)=>{if(files(event)){depth.current=Math.max(0,depth.current-1);if(!depth.current)setDragging(false);}};
    const drop=(event:DragEvent)=>{if(!files(event))return;event.preventDefault();depth.current=0;setDragging(false);add([...event.dataTransfer?.files??[]]);};
    window.addEventListener("dragenter",enter);window.addEventListener("dragover",over);window.addEventListener("dragleave",leave);window.addEventListener("drop",drop);
    return()=>{window.removeEventListener("dragenter",enter);window.removeEventListener("dragover",over);window.removeEventListener("dragleave",leave);window.removeEventListener("drop",drop);};
  },[add]);
  return dragging;
}
