// 输入区附件条：桌面滚轮竖滑转横滚，触摸横滑；图片点开放大，视频只显示封面/图标并点开全屏。
import {useEffect,useRef,useState} from "react";
import type {Attachment} from "../../domain/protocol";
import {useOverlayStore} from "../../store/stores";
import {Icon} from "../../ui/common/Icon";
import {IconButton} from "../../ui/common/IconButton";

function VideoCoverButton({poster,alt,onClick}:{poster?:string;alt:string;onClick:()=>void}) {
  const [failed,setFailed]=useState(false);
  return <button type="button" className="attachment-thumb video-thumb" aria-label={`查看视频 ${alt}`} onClick={onClick}>
    {poster&&!failed?<img src={poster} alt="" onError={()=>setFailed(true)}/>:<Icon slot="file.video" size={22}/>}
    <span className="video-thumb-play"><Icon slot="ui.play" size={12}/></span>
  </button>;
}

export function AttachmentStrip({files,onRemove}:{files:Attachment[];onRemove:(index:number)=>void}){
  const strip=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const el=strip.current;if(!el)return;
    const onWheel=(event:WheelEvent)=>{
      if(Math.abs(event.deltaY)<=Math.abs(event.deltaX))return;
      event.preventDefault();
      el.scrollLeft+=event.deltaY*(event.deltaMode===1?16:1);
    };
    el.addEventListener("wheel",onWheel,{passive:false});
    return()=>el.removeEventListener("wheel",onWheel);
  },[files.length]);
  return <div className="attach-preview" ref={strip}>{files.map((file,index)=><div className="attachment" key={`${file.name}-${index}`}>
    {file.isImage?<button type="button" className="attachment-thumb" aria-label={`查看图片 ${file.name}`} onClick={()=>useOverlayStore.setState({image:{src:`data:${file.mime};base64,${file.data}`,alt:file.name,gallery:files.filter(item=>item.isImage).map(item=>({src:`data:${item.mime};base64,${item.data}`,alt:item.name}))}})}><img src={`data:${file.mime};base64,${file.data}`} alt=""/></button>
      :file.isVideo?<VideoCoverButton poster={file.poster} alt={file.name} onClick={()=>useOverlayStore.setState({video:{src:`data:${file.mime||"video/mp4"};base64,${file.data}`,poster:file.poster,alt:file.name}})}/>
      :<Icon slot="ui.doc"/>}
    <span>{file.name}</span>
    <IconButton aria-label={`移除 ${file.name}`} onClick={()=>onRemove(index)}><Icon slot="ui.x" size={15}/></IconButton>
  </div>)}</div>;
}
