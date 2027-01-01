// 自绘视频播放器：默认只显示封面，点击后才设置 src 流式加载；控制条全部自绘，不用原生 controls。
import {useEffect,useRef,useState,type KeyboardEvent,type PointerEvent as ReactPointerEvent} from "react";
import {formatClock} from "../../domain/media";
import {Icon} from "../../ui/common/Icon";
import {Button} from "../../ui/common/Controls";
import "./video.css";

type Props={src:string;poster?:string;alt:string;fullscreen?:boolean;startAt?:number;autoplay?:boolean;onExpand?:(time:number,playing:boolean)=>void};

function SeekBar({time,duration,onSeek}:{time:number;duration:number;onSeek:(time:number)=>void}){
  const track=useRef<HTMLDivElement>(null);
  const [drag,setDrag]=useState<number>();
  const ratio=Math.max(0,Math.min(1,(drag??time)/(duration||1)));
  const at=(clientX:number)=>{
    const rect=track.current?.getBoundingClientRect();if(!rect?.width)return 0;
    return Math.max(0,Math.min(1,(clientX-rect.left)/rect.width));
  };
  const finish=(event:ReactPointerEvent<HTMLDivElement>)=>{
    if(drag===undefined)return;
    onSeek(drag*duration);
    try{event.currentTarget.releasePointerCapture(event.pointerId);}catch{/* 已释放。 */}
    setDrag(undefined);
  };
  return <div ref={track} className={`video-seek${drag!==undefined?" dragging":""}`} role="slider" tabIndex={0}
    aria-label="播放进度" aria-valuemin={0} aria-valuemax={Math.round(duration)} aria-valuenow={Math.round(time)}
    onPointerDown={event=>{
      if(duration<=0)return;
      event.stopPropagation();
      try{event.currentTarget.setPointerCapture(event.pointerId);}catch{/* 触控已结束。 */}
      setDrag(at(event.clientX));
    }}
    onPointerMove={event=>{if(drag!==undefined)setDrag(at(event.clientX));}}
    onPointerUp={finish} onPointerCancel={event=>{setDrag(undefined);try{event.currentTarget.releasePointerCapture(event.pointerId);}catch{/* 已释放。 */}}}
    onClick={event=>event.stopPropagation()}>
    <span className="video-seek-rail"/>
    <span className="video-seek-fill" style={{width:`${ratio*100}%`}}/>
    <span className="video-seek-thumb" style={{left:`${ratio*100}%`}}/>
  </div>;
}

/** One player used both inline (cover until play) and in the fullscreen lightbox. */
export function VideoPlayer({src,poster,alt,fullscreen=false,startAt,autoplay=false,onExpand}:Props){
  const video=useRef<HTMLVideoElement>(null);
  const wantPlay=useRef(autoplay);
  const [armed,setArmed]=useState(fullscreen);
  const [playing,setPlaying]=useState(false);
  const [ended,setEnded]=useState(false);
  const [muted,setMuted]=useState(false);
  const [time,setTime]=useState(startAt??0);
  const [duration,setDuration]=useState(0);
  const [posterOk,setPosterOk]=useState(!!poster);
  const [error,setError]=useState<string>();
  // 只有用户点了播放（或从全屏放大进入）才挂载 video 并设置 src，封面阶段不会请求视频字节。
  const arm=()=>{if(armed)return;wantPlay.current=true;setError(undefined);setArmed(true);};
  useEffect(()=>{
    if(!armed)return;
    const el=video.current;if(!el)return;
    if(wantPlay.current){void el.play().catch(()=>{/* 首次手势后若被拦截，用户可再点一次。 */});wantPlay.current=false;}
  },[armed]);
  const toggle=()=>{
    if(!armed){arm();return;}
    const el=video.current;if(!el)return;
    if(error){setError(undefined);el.load();wantPlay.current=true;void el.play().catch(()=>{/* 仍失败就再点一次。 */});return;}
    if(el.paused||el.ended)void el.play().catch(()=>{/* 保持暂停状态让用户重试。 */});
    else el.pause();
  };
  const seek=(next:number)=>{const el=video.current;if(!el||!Number.isFinite(next))return;el.currentTime=Math.max(0,Math.min(duration||next,next));setTime(el.currentTime);};
  const key=(event:KeyboardEvent<HTMLDivElement>)=>{
    if((event.target as HTMLElement).closest("button"))return;
    if(event.key===" "||event.key==="k"){event.preventDefault();toggle();}
    else if(event.key==="ArrowRight"){event.preventDefault();seek((video.current?.currentTime??time)+5);}
    else if(event.key==="ArrowLeft"){event.preventDefault();seek((video.current?.currentTime??time)-5);}
    else if(event.key==="m"){setMuted(value=>!value);}
  };
  return <div className={`video-frame${fullscreen?" fullscreen":""}${playing?" playing":""}`} tabIndex={0} onKeyDown={key} onClick={event=>{event.stopPropagation();}}>
    {armed&&<video ref={video} src={src} poster={posterOk?poster:undefined} preload="metadata" playsInline muted={muted}
      aria-label={alt} tabIndex={-1}
      onLoadedMetadata={event=>{
        const el=event.currentTarget;setDuration(Number.isFinite(el.duration)?el.duration:0);
        if(startAt&&startAt>0&&startAt<(Number.isFinite(el.duration)?el.duration:Infinity))el.currentTime=startAt;
      }}
      onTimeUpdate={event=>setTime(event.currentTarget.currentTime)}
      onDurationChange={event=>setDuration(Number.isFinite(event.currentTarget.duration)?event.currentTarget.duration:0)}
      onPlay={()=>{setPlaying(true);setEnded(false);}} onPause={()=>setPlaying(false)} onEnded={()=>{setPlaying(false);setEnded(true);}}
      onError={()=>{setPlaying(false);setError("视频无法播放");}}/>}
    {(!armed||error)&&<div className="video-cover">
      {poster&&posterOk?<img src={poster} alt="" draggable={false} onError={()=>setPosterOk(false)}/>:
        <span className="video-cover-empty"><Icon slot="file.video" size={34}/><small>{alt}</small></span>}
      <Button className="video-cover-play" aria-label={error?"重新加载视频":`播放 ${alt}`} onClick={toggle}>
        <Icon slot={error?"refresh":"ui.play"} size={fullscreen?36:28}/>
      </Button>
      {error&&<span className="video-error">{error}</span>}
      {!fullscreen&&!error&&posterOk&&<span className="video-badge">视频</span>}
    </div>}
    {armed&&!error&&<div className="video-shade" onClick={event=>{event.stopPropagation();toggle();}}>
      {!playing&&<Button className="video-center" aria-label={ended?"重播":"播放"} onClick={event=>{event.stopPropagation();toggle();}}><Icon slot={ended?"refresh":"ui.play"} size={30}/></Button>}
      <div className="video-controls" onClick={event=>event.stopPropagation()}>
        <Button className="video-btn" aria-label={playing?"暂停":"播放"} onClick={toggle}><Icon slot={playing?"ui.pause":"ui.play"} size={18}/></Button>
        <SeekBar time={time} duration={duration} onSeek={seek}/>
        <span className="video-time">{formatClock(time)} / {formatClock(duration)}</span>
        <Button className="video-btn" aria-label={muted?"取消静音":"静音"} onClick={()=>setMuted(value=>!value)}><Icon slot={muted?"ui.mute":"ui.volume"} size={18}/></Button>
        {onExpand&&!fullscreen&&<Button className="video-btn" aria-label="放大视频" onClick={()=>{
          const el=video.current;const now=el?.currentTime??time,wasPlaying=!!el&&!el.paused&&!el.ended;
          el?.pause();onExpand(now,wasPlaying);
        }}><Icon slot="ui.expand" size={18}/></Button>}
      </div>
    </div>}
  </div>;
}
