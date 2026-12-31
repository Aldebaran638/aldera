// 会话行渲染：侧栏与「历史会话」页共用同一套行与状态标记。
// 放在 features/navigation/ 是为了让 ui/layout/ 不再反向依赖 screens/。
import {useCallback,useState} from "react";
import {api,navigate,newSession} from "../../store/runtime";
import {useAuthStore,useChatStore,useNavigationStore,type SessionStatus} from "../../store/stores";
import type {SessionPending,SessionRow} from "../../domain/protocol";
import {useRequest} from "../../hooks/useRequest";
import {Icon} from "../../ui/common/Icon";
import {PendingDetails,SessionMarks} from "../chat/SessionMarks";
import {SidebarSessionRow} from "./SidebarSessionRow";
import {SegmentedControl} from "../../ui/common/Atoms";
import {Disclosure} from "../../ui/common/Disclosure";
import {Button} from "../../ui/common/Controls";

// 运行中和等待用户处理的会话优先置顶；其余才按最近修改时间排序。
export function sessionRunning(row: SessionRow, statuses: Record<string, SessionStatus>): boolean {
  const live=statuses[row.path];
  return live ? live.running || live.phase === "running" : row.running || row.phase === "running";
}
export function sessionBlocked(row: SessionRow, statuses: Record<string, SessionStatus>): boolean {
  const pending=statuses[row.path]?.pending ?? row.pending;
  return (pending?.dialogs ?? 0) > 0;
}
function pendingActive(pending?: SessionPending): boolean {
  return (pending?.questions ?? 0)+(pending?.dialogs ?? 0)+(pending?.queue ?? 0)+(pending?.blocked ?? 0)+(pending?.reviews ?? 0)>0;
}
function sessionRank(row: SessionRow, statuses: Record<string, SessionStatus>): number {
  if (sessionRunning(row,statuses)) return 2;
  const live=statuses[row.path];
  return pendingActive(live ? live.pending : row.pending) ? 1 : 0;
}
export function sortSessionRows(rows: SessionRow[], statuses: Record<string, SessionStatus>): SessionRow[] {
  return [...rows].sort((a,b)=>sessionRank(b,statuses)-sessionRank(a,statuses)||Date.parse(b.modified)-Date.parse(a.modified));
}

// 加载态不占位：只画一条 2px 细条（绝对定位），加载结束后下面的会话列表不会整体上弹。
// 文字仍在 DOM 里供读屏（sr-only），不是“悄悄没了”。
export function Status({loading,error}:{loading:boolean;error?:string}){
  if(error)return <p className="error" role="alert">{error}</p>;
  return <div className={`status-slot${loading?" is-busy":""}`} role="status">
    <span className="sr-only">{loading?"正在加载…":""}</span>
  </div>;
}

export function SessionCard({row,fallback,compact=false}:{row:SessionRow;fallback?:string;compact?:boolean}){
  const live=useNavigationStore(s=>s.statuses[row.path]);
  const active=useChatStore(s=>s.session?.sessionFile===row.path);
  const cwd=row.cwd||fallback;
  const subtitle=`${row.messageCount} 条消息 · ${new Date(row.modified).toLocaleDateString()}`;
  if(compact)return <SidebarSessionRow row={row} subtitle={subtitle} fallbackCwd={fallback}/>;
  const open=()=>{ if(cwd) navigate({screen:"chat",target:{cwd,sessionFile:row.path}}); };
  const pending=live?live.pending:row.pending;
  return <div className={`sidebar-session${active?" active":""}`}>
    <Button className="nav-row session-row" type="button" data-path={row.path} aria-current={active?"page":undefined} disabled={!cwd} onClick={open}>
      <Icon slot="ui.chat" size={16}/><span className="session-copy"><strong>{row.name||row.firstMessage.trim().replace(/\s+/g," ")||"新会话"}</strong><small>{subtitle}</small></span>
    </Button>
    <span className="sidebar-session-meta">
      <PendingDetails pending={pending} onOpen={open}/>
      <SessionMarks hideBadge phase={live?.phase??row.phase??(row.running?"running":row.interrupted?"interrupted":"ended")} pending={pending}/>
    </span>
  </div>;
}

export function SessionList({cwd,compact=false}:{cwd?:string;compact?:boolean}){
  const revision=useNavigationStore(s=>s.listRevision),active=useChatStore(s=>s.session),statuses=useNavigationStore(s=>s.statuses);
  const [filter,setFilter]=useState<"all"|"running"|"blocked"|"idle">("all");
  const loader=useCallback((signal:AbortSignal)=>api.sessions(cwd,signal),[cwd]);
  const {data,error,loading}=useRequest(loader,revision);
  const rows=data?.sessions??[];
  const live=active?.sessionFile && active.cwd && (!cwd||cwd===active.cwd) && !rows.some(row=>row.path===active.sessionFile) ? {
    path:active.sessionFile,id:active.sessionFile,cwd:active.cwd,name:active.sessionTitle,created:new Date().toISOString(),modified:new Date().toISOString(),
    messageCount:0,firstMessage:"",allMessagesText:"",open:true,running:active.streaming,interrupted:false,
  }:undefined;
  const display=live?[live,...rows]:rows;
  const pending=useNavigationStore(s=>s.pending);
  const connection=useAuthStore(s=>s.connection);
  const sorted=sortSessionRows(display,statuses);
  const groups=new Map<string,SessionRow[]>();
  if(!cwd)for(const row of sorted){const dir=row.cwd||"未知目录";const group=groups.get(dir)??[];group.push(row);groups.set(dir,group);}
  const groupOf=(row:SessionRow):"blocked"|"running"|"idle"=>sessionBlocked(row,statuses)?"blocked":sessionRunning(row,statuses)?"running":"idle";
  const shown=compact||filter==="all"?sorted:sorted.filter(row=>groupOf(row)===filter);
  const countOf=(kind:"all"|"running"|"blocked"|"idle")=>kind==="all"?sorted.length:sorted.filter(row=>groupOf(row)===kind).length;
  return <div className={compact?"sidebar-sessions":"sessions-body"}>
    {cwd&&<div className="page-actions"><Button variant="primary" disabled={pending||connection!=="online"} onClick={()=>newSession(cwd)}>新会话</Button></div>}
    {!compact&&<SegmentedControl label="会话筛选" value={filter} onChange={setFilter} options={[
      {value:"all",text:"全部",count:countOf("all")},
      {value:"running",text:"运行中",count:countOf("running")},
      {value:"blocked",text:"阻塞",count:countOf("blocked")},
      {value:"idle",text:"空闲",count:countOf("idle")},
    ]}/>}
    <Status loading={loading} error={error}/>{data&&!display.length&&<p className="muted">这里还没有会话。</p>}{!compact&&display.length>0&&!shown.length&&<p className="muted">这一档暂时没有会话。</p>}
    {cwd?<div className="row-list">{shown.map(row=><SessionCard key={row.path} row={row} fallback={cwd} compact={compact}/>)}</div>:[...groups].map(([dir,rows0])=>{const rows=rows0.filter(row=>shown.includes(row));return rows.length?<Disclosure className="session-group" key={dir} defaultOpen={!compact} summary={<><span>{dir} · {rows.length}</span><Icon slot="ui.arrowDown" size={14} className="chev"/></>}><div className="row-list">{rows.map(row=><SessionCard key={row.path} row={row}/>)}</div></Disclosure>:null;})}
  </div>;
}
