import {Fragment,useEffect,useRef,useState,type FormEvent} from "react";
import {navigate,send} from "../store/runtime";
import {useChatStore,useNavigationStore,useOverlayStore} from "../store/stores";
import {QuestionBar,SessionInbox} from "../features/inbox/SessionInbox";
import {usePluginEntries} from "../features/plugins/PluginEntries";
import {useAnimatedClose} from "../hooks/useAnimatedClose";
import {TerminalPanel} from "../features/terminal/TerminalPanel";
import {Appearance,NavToggle} from "../features/navigation/AppChrome";
import {ChatFlow} from "../features/chat/ChatFlow";
import {TaskModeBar} from "../features/chat/TaskModeBar";
import {Composer} from "../features/composer/Composer";
import {PendingDialog} from "../features/pending/PendingDialog";
import {TaskPanel} from "../features/tasks/TaskPanel";
import {SessionMenu} from "../features/menus/SessionMenu";
import {Icon} from "../ui/common/Icon";
import {IconButton} from "../ui/common/IconButton";
import {PageHeader} from "../ui/layout/PageHeader";
import {useBackLayer} from "../ui/overlays/useBackLayer";
import {BackButton} from "../ui/overlays/BackButton";

export function ChatScreen({sessionFile,workspace}:{sessionFile:string;workspace?:string}){
  const session=useChatStore(s=>s.session);
  const board=useChatStore(s=>s.board);
  const reviewCount=useNavigationStore(s=>s.statuses[sessionFile]?.pending?.reviews??0);
  const pendingExecution=useChatStore(s=>s.pendingExecution);
  const reviewPending=reviewCount>0||pendingExecution;
  const [panel,setPanel]=useState<"inbox"|"tasks"|"terminal"|undefined>(()=>useOverlayStore.getState().terminalId?"terminal":undefined);
  const closePanel=()=>setPanel(undefined);
  const authorized=usePluginEntries("composer").some(item=>item.plugin==="terminal"&&item.entry==="panel");
  const terminal=authorized?(id:string)=>{
    useOverlayStore.setState({terminalId:id,terminalText:"",termNotice:undefined});
    setPanel("terminal");
  }:undefined;
  useEffect(()=>{
    if(!authorized&&panel==="terminal")setPanel(undefined);
  },[authorized,panel]);
  // Cards and the inbox can ask for the requirement tree without owning the panel state.
  const request=useOverlayStore(s=>s.panelRequest);
  useEffect(()=>{/* The request is consumed once: an old click must not reopen the panel after a remount. */
    if(request){setPanel(request.panel);useOverlayStore.setState({panelRequest:undefined});}
  },[request]);
  // Render from the request directly so the panel appears in the same commit as the click; the effect only clears it.
  const openPanel=panel??request?.panel;
  const [menu,setMenu]=useState(false),[title,setTitle]=useState<string>();
  const menuAnchor=useRef<HTMLButtonElement|null>(null);
  useBackLayer({when: title !== undefined, onClose: () => setTitle(undefined)});
  const rename=(event:FormEvent)=>{event.preventDefault();if(title?.trim())send({type:"rename",name:title.trim()});setTitle(undefined);};
  const ctx=session?.contextUsage, usage=ctx?.percent;
  // 上下文窗口总量：宽度够时一起显示，让"29%"有个可比的基数
  const window=ctx?.contextWindow, total=typeof window==="number"?window>=1000?`${Math.round(window/1000)}k`:String(window):undefined;
  return <section className="screen-chat" id="screen-chat">
    <PageHeader className="chat-top" mainClassName="chat-top-main"
      left={workspace?<IconButton aria-label="切换工作区会话" title={workspace} onClick={()=>navigate({screen:'sessions',cwd:workspace})}><Icon slot="ui.chat"/></IconButton>:<Fragment><NavToggle/><BackButton label="返回主页" fallback={()=>navigate({screen:"home"})}/></Fragment>}
      main={<Fragment>{title===undefined?<div id="chat-title" className="chat-title" title={session?.sessionTitle} onDoubleClick={()=>setTitle(session?.sessionTitle??"")}>{session?.sessionTitle??"新会话"}</div>:<form onSubmit={rename}><input className="title-edit" autoFocus aria-label="会话名称" value={title} onChange={event=>setTitle(event.target.value)} onBlur={()=>setTitle(undefined)}/></form>}
      {typeof usage==="number"&&<IconButton id="ctx-chip" className={`ctx-chip ${usage>=90?" danger":usage>=75?" warn":""}`} title={`点击压缩上下文${total?` · 上限 ${total}`:""}`} aria-label={`上下文占用 ${Math.round(usage)}%${total?`，上限 ${total}`:""}`} onClick={()=>send({type:"compact"})}>
        <span className="ctx-bar"><span className="ctx-fill" style={{width:`${Math.max(0,Math.min(100,usage))}%`}}/></span><span className="ctx-label">{Math.round(usage)}%</span>{total&&<span className="ctx-total">/ {total}</span>}
      </IconButton>}</Fragment>}
      right={<Fragment><IconButton ref={menuAnchor} id="chat-menu" aria-label="会话选项" aria-expanded={menu} data-menu-anchor onClick={()=>setMenu(open=>!open)}><Icon slot="ui.moreV"/></IconButton><Appearance/></Fragment>}
    />
    {/* key 让会话切换重建 ChatFlow：贴底状态、分页游标、滚动位置全部从干净状态开始 */}
    <ChatFlow key={sessionFile} sessionFile={sessionFile}/>
    {board&&<TaskModeBar board={board} sessionFile={sessionFile} reviewPending={reviewPending} open={()=>setPanel("tasks")}/>}
    <QuestionBar open={()=>setPanel("inbox")}/><PendingDialog sessionFile={sessionFile}/><Composer sessionFile={sessionFile} terminal={terminal}/>
    {menu&&<SessionMenu anchorRef={menuAnchor} close={()=>setMenu(false)} rename={()=>setTitle(session?.sessionTitle??"")} tasks={board?()=>setPanel("tasks"):undefined} inbox={()=>setPanel("inbox")} prompts={()=>navigate({screen:"prompts"})} skills={()=>navigate({screen:"skills"})} requests={()=>navigate({screen:"requests"})}/>}
    {openPanel==="inbox"&&<SessionInbox sessionFile={sessionFile} close={closePanel} tasks={()=>setPanel("tasks")} terminal={terminal}/>}
    {authorized&&openPanel==="terminal"&&<SessionTerminal close={closePanel}/>}
    {openPanel==="tasks"&&board&&<TaskPanel board={board} sessionFile={sessionFile} close={closePanel}/>}
  </section>;
}

function SessionTerminal({close}:{close:()=>void}){
  const {closing,requestClose}=useAnimatedClose(()=>{
    useOverlayStore.setState({terminalId:undefined,terminalText:"",termNotice:undefined});
    close();
  });
  return <TerminalPanel closing={closing} close={requestClose}/>;
}
