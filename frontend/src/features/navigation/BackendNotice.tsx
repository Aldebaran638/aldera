// 全局维护公告：后端切换/重启时贴在顶栏下方滑出，不清空聊天区。
// 信号只有三路：连接状态（离线=重启中、恢复=已恢复）、服务端「切换后端」错误帧（=已发起/503）。
import {useEffect,useRef,useState} from "react";
import {useAuthStore,useNavigationStore} from "../../store/stores";
import {StatusDot} from "../../ui/common/Status";
import {motionTokens} from "../../theme/motionTokens";

type Kind="requested"|"restarting"|"switching"|"recovered";
type Episode={kind:Kind;since:number};
const COPY:Record<Kind,{title:string;tone:"warn"|"ok";meta:(secs:number)=>string}>={
  requested:{title:"已发起 restart",tone:"warn",meta:()=>"即将切服"},
  restarting:{title:"后端重启中",tone:"warn",meta:secs=>`restart · ${secs}s`},
  switching:{title:"后端切换中",tone:"warn",meta:secs=>`503 · ${secs}s`},
  recovered:{title:"后端已恢复",tone:"ok",meta:()=>"online"},
};

export function BackendNotice(){
  const connection=useAuthStore(s=>s.connection);
  const switchAt=useNavigationStore(s=>s.backendSwitchAt);
  const [episode,setEpisode]=useState<Episode|null>(null);
  const [dismissed,setDismissed]=useState(0);
  const [shown,setShown]=useState<Episode|null>(null);
  const [closing,setClosing]=useState(false);
  const [now,setNow]=useState(()=>Date.now());
  const wasOnline=useRef(false);
  useEffect(()=>{if(connection==="online")wasOnline.current=true;},[connection]);
  // 服务端错误帧到达：在线时是「已发起」，离线时是「切换中 503」。
  useEffect(()=>{
    if(!switchAt)return;
    setEpisode(prev=>prev??{kind:connection==="online"?"requested":"switching",since:switchAt});
  },[switchAt,connection]);
  useEffect(()=>{
    if(connection==="online"){
      setEpisode(prev=>!prev||prev.kind==="recovered"?prev:{kind:"recovered",since:Date.now()});
      return;
    }
    if(connection==="unauthorized")return;
    if(wasOnline.current)setEpisode(prev=>{
      if(prev&&prev.kind!=="recovered")return prev.kind==="requested"?{kind:"restarting",since:prev.since}:prev;
      return {kind:"restarting",since:Date.now()};
    });
  },[connection]);
  const visible=episode&&episode.since!==dismissed?episode:null;
  // 进出场：出现即挂载播入场动画；消失先播退场（--dur-exit）再卸载，不硬切。
  useEffect(()=>{
    if(visible){setShown(visible);setClosing(false);return;}
    if(!shown)return;
    setClosing(true);
    const timer=setTimeout(()=>{setShown(null);setClosing(false);},motionTokens().exit);
    return ()=>clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- shown is the mount guard
  },[visible?.since,visible?.kind]);
  // 恢复提示自动收起。
  useEffect(()=>{
    if(!visible||visible.kind!=="recovered")return;
    const timer=setTimeout(()=>setDismissed(visible.since),3500);
    return ()=>clearTimeout(timer);
  },[visible]);
  // 计时卡每半秒走一格（tabular-nums 由 CSS 保证不抖）。
  useEffect(()=>{
    if(!visible||visible.kind==="recovered")return;
    const timer=setInterval(()=>setNow(Date.now()),500);
    return ()=>clearInterval(timer);
  },[visible?.since,visible?.kind]);
  if(!shown)return null;
  const copy=COPY[shown.kind];
  const secs=Math.max(0,Math.floor((now-shown.since)/1000));
  const dismiss=()=>setDismissed(shown.since);
  const retry=()=>{try{location.reload();}catch{/* 嵌入式 WebView 无 reload 时靠自动重连。 */}};
  return <div className={`backend-notice${closing?" closing":""}`} role="status">
    <div className="backend-notice-card">
      <StatusDot tone={copy.tone} pulse={shown.kind!=="recovered"}/>
      <span className="backend-title">{copy.title}</span>
      <span className="backend-meta">{copy.meta(secs)}</span>
      <span className="backend-actions">
        {(shown.kind==="restarting"||shown.kind==="switching")&&<button type="button" className="ui-btn" onClick={retry}>重试</button>}
        <button type="button" className="ui-btn" onClick={dismiss}>{shown.kind==="recovered"?"关闭":"收起"}</button>
      </span>
    </div>
  </div>;
}
