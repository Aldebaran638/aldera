// Android 离线快照提示：FrontendShell 只注入缓存标记，顶栏下方浮层与重连收起由这里接管。
import {useEffect,useState} from "react";
import {useAuthStore} from "../../store/stores";
import {StatusDot} from "../../ui/common/Status";
import {Button} from "../../ui/common/Controls";
import {motionTokens} from "../../theme/motionTokens";

const MARKER = 'meta[name="aldera-cached-shell"]';

function hasCachedMarker() {
  return typeof document !== "undefined" && document.querySelector(MARKER) !== null;
}

export function CachedShellNotice({cached = hasCachedMarker()}:{cached?:boolean} = {}){
  const connection=useAuthStore(s=>s.connection);
  const [phase,setPhase]=useState<"cached"|"recovered">(()=>connection==="online"?"recovered":"cached");
  const [shown,setShown]=useState(cached);
  const [closing,setClosing]=useState(false);
  useEffect(()=>{
    if(cached&&shown&&phase==="cached"&&connection==="online")setPhase("recovered");
  },[cached,shown,phase,connection]);
  // 恢复在线后短暂确认，再走统一退场收起；不留在屏幕上打断后续操作。
  useEffect(()=>{
    if(!cached||!shown||phase!=="recovered")return;
    const timer=setTimeout(()=>setClosing(true),1000);
    return ()=>clearTimeout(timer);
  },[cached,shown,phase]);
  useEffect(()=>{
    if(!closing)return;
    const timer=setTimeout(()=>{setShown(false);setClosing(false);},motionTokens().exit);
    return ()=>clearTimeout(timer);
  },[closing]);
  if(!cached||!shown)return null;
  const recovered=phase==="recovered";
  const reload=()=>{try{location.reload();}catch{/* 嵌入式 WebView 无 reload 时仍可手动拉取页面。 */}};
  return <div className={`backend-notice cached-shell-notice${closing?" closing":""}`} role="status">
    <div className={`backend-notice-card ${recovered?"is-ok":"is-warn"}`}>
      <StatusDot tone={recovered?"ok":"warn"} pulse={!recovered}/>
      <span className="backend-title">{recovered?"已恢复在线":"离线缓存页"}</span>
      <span className="backend-meta">{recovered?"online":"· 上次快照"}</span>
      {!recovered&&<span className="backend-actions">
        <Button onClick={reload}>刷新</Button>
        <Button aria-label="关闭离线提示" onClick={()=>setClosing(true)}>×</Button>
      </span>}
    </div>
  </div>;
}
