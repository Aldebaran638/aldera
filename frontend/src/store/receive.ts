import {chatReducer} from "../domain/chatReducer";
import type {ServerMessage} from "../domain/protocol";
import {notify,useAuthStore,useChatStore,useNavigationStore,useOverlayStore} from "./stores";
import {batchKey,dismissQuestionInput} from "./questionInput";
import {copyToClipboard} from "../ui/common/clipboard";
import {receiveIdeas} from "./ideas";
import {send,promptAcknowledged,promptRejected} from "./runtime";
import {applyRemoteBindings} from "./shortcuts";
import {applyRemoteAliases} from "./aliases";

export function updateChat(action:Parameters<typeof chatReducer>[1]) {
  useChatStore.setState(state=>({chat:chatReducer(state.chat,action)}));
}
let reloadQueued=false;
/** Reload only once the socket is back; a reload into a switching server blanks the WebView. */
function reloadWhenReady(tries = 20) {
	if (useAuthStore.getState().connection === "online" || tries <= 0) { location.reload(); return; }
	setTimeout(() => reloadWhenReady(tries - 1), 500);
}
export function receive(message:ServerMessage) {
  const state=useChatStore.getState();
  const session=state.session;
  const scope="sessionFile" in message ? message.sessionFile : undefined;
  // 不在聊天页时 chat store 里没有会话（灵感、会话 Skill 都是自己的页），
  // 这时按当前路由看的是哪个会话来判断，否则这些页的回执会被当成别人的消息丢掉。
  const route=useNavigationStore.getState().route;
  const viewing=session?.sessionFile??(route.screen==="ideas"||route.screen==="session-skills"?route.sessionFile:undefined);
  if(message.type==="session_status") {
    const statuses=useNavigationStore.getState().statuses;
    const previous=statuses[message.sessionFile]?.running;
    const phase=message.phase??(message.running?"running":"ended");
    const prior=statuses[message.sessionFile];
    const a=prior?.pending,b=message.pending;
    if(prior?.phase===phase&&prior.running===message.running&&a?.questions===b?.questions&&a?.dialogs===b?.dialogs&&
      a?.blocked===b?.blocked&&a?.queue===b?.queue&&a?.reviews===b?.reviews)return;
    const next={phase,running:message.running,pending:message.pending};
    const priorRunning=prior?.running ?? false,priorPending=!!a&&((a.questions??0)+(a.dialogs??0)+(a.queue??0)+(a.blocked??0)+(a.reviews??0)>0);
    const nextPending=!!b&&((b.questions??0)+(b.dialogs??0)+(b.queue??0)+(b.blocked??0)+(b.reviews??0)>0);
    const reprioritize=priorRunning!==next.running||priorPending!==nextPending;
    useNavigationStore.setState(s=>({statuses:{...s.statuses,[message.sessionFile]:next},...(reprioritize?{recentRevision:s.recentRevision+1}:{})}));
    if(previous&&!message.running&&!windowHasNative()&&typeof Notification!=="undefined"&&Notification.permission==="granted"&&(session?.sessionFile!==message.sessionFile||document.hidden||useNavigationStore.getState().route.screen!=="chat")){
      try {const notice=new Notification("会话结束",{tag:`pimobile-${message.sessionFile}`,icon:"/icon-192.png"});notice.onclick=()=>window.focus();}catch{/* Notification API can be unavailable in WebView. */}
    }
    return;
  }
  if(scope && scope!==viewing)return;
  switch(message.type){
    case "ideas-result":case "ideas-changed":receiveIdeas(message,send);break;
    case "task-state":useChatStore.setState({board:message.board});break;
    case "task-result":useChatStore.setState({board:message.board,taskResult:{requestId:message.requestId,error:message.error,ideaTaskIds:message.ideaTaskIds}});break;
    case "task-export-result":{
      // The export is a local download: no server copy, no second source of the same data.
      const url=URL.createObjectURL(new Blob([message.content],{type:"text/markdown;charset=utf-8"}));
      const link=document.createElement("a");
      link.href=url;link.download=message.filename;link.click();
      URL.revokeObjectURL(url);
      notify(`已导出 ${message.filename}`);
      break;
    }
    case "plugins-changed":window.dispatchEvent(new Event("pi-plugins-changed"));break;
    case "shortcuts":applyRemoteBindings(message.bindings);break;
    case "aliases":applyRemoteAliases(message.aliases);break;
    case "models":useChatStore.setState({models:message.models});break;
    case "state":if(session?.sessionFile&&message.sessionFile===session.sessionFile){
      useChatStore.setState(typeof message.planActive==="boolean"?{session:message,plan:message.planActive}:{session:message});
    }break;
    case "branch-reset":{
      if(!session||message.sessionFile!==session.sessionFile)break;
      useChatStore.setState({
        chat:chatReducer(useChatStore.getState().chat,{type:"branch",history:message.history}),
        cursor:message.historyPage,session:message.state,board:message.board,taskResult:undefined,
        plan:!!message.state.planActive,planMarkdown:message.state.planMarkdown,pendingExecution:!!message.state.pendingExecution,
      });
      break;
    }
    case "event":{
      if(!session)return;
      if(message.event.type==="compaction_start")useChatStore.setState({session:{...session,compacting:true}});
      if(message.event.type==="compaction_end")useChatStore.setState({session:{...session,compacting:false}});
      if(message.event.type==="agent_settled"){
        useChatStore.setState({session:{...session,streaming:false}});
        if(reloadQueued){reloadQueued=false;reloadWhenReady();}
      }
      updateChat({type:"event",event:message.event});break;
    }
    case "bash_start":case "bash_chunk":case "bash_result":{
      if(!session||(!scope&&!state.bashRunning))break;
      useChatStore.setState({bashRunning:message.type!=="bash_result"});
      updateChat({type:"bash",frame:message});break;
    }
    case "questions-state":if(message.sessionFile===session?.sessionFile)useOverlayStore.setState({questions:message.questions});break;
    case "ui-dismiss": {
      const dialog=useOverlayStore.getState().dialog;
      if(!message.keepDraft&&message.sessionFile&&dialog?.type==="ui-batch"&&dialog.id===message.id){
        try{sessionStorage.removeItem(batchKey(message.sessionFile,dialog));}
        catch{notify("本机批次草稿清理失败");}
      }
      if(message.sessionFile)dismissQuestionInput(message.sessionFile,message.id);
      useOverlayStore.setState(s=>s.dialog?.id===message.id?{dialog:undefined}:{});break;
    }
    case "ui-select":case "ui-confirm":case "ui-input":case "ui-editor":case "ui-question":case "ui-batch":
      if(session)useOverlayStore.setState({dialog:message});break;
    case "user_prompt":promptAcknowledged(message.sessionFile,message.text);break;
    case "ui-notify":notify(message.message);break;
    case "ui-status":if(message.key!=="background-questions")useOverlayStore.setState({uiStatus:message.text});break;
    case "terminals":case "shell-tasks":{
      const terminals=message.terminals??message.tasks??[];
      const id=useOverlayStore.getState().terminalId;
      if(id&&!terminals.some(item=>item.id===id)){
        useOverlayStore.setState({terminals,terminalId:undefined,terminalText:"",termNotice:undefined});
        notify("原终端已断开或不可用，未重跑命令");
      }else useOverlayStore.setState({terminals});
      break;
    }
    case "browser-state":{
      useOverlayStore.setState(s=>({browserFrame:s.browserActiveId===message.activeId?s.browserFrame:undefined,browserError:undefined,browserPages:message.pages,browserActiveId:message.activeId,browserController:message.controller}));break;
    }
    case "browser-frame":{
      if(message.pageId===useOverlayStore.getState().browserActiveId){
        useOverlayStore.setState({browserFrame:message.data});
        window.dispatchEvent(new CustomEvent('pi-browser-fields',{detail:message.fields??[]}));
      }break;
    }
    case "browser-transfer":{
      const overlay=useOverlayStore.getState();
      if(overlay.browserController!=="self")break;
      const event=message.event;
      if(event.kind==="error")useOverlayStore.setState({browserError:event.message});
      else if(event.kind==="choose"&&message.id===overlay.browserActiveId)window.dispatchEvent(new CustomEvent("pi-browser-choose",{detail:event.ticket}));
      else if(event.kind==="download"){
        const url=URL.createObjectURL(new Blob([Uint8Array.from(atob(event.data),c=>c.charCodeAt(0))],{type:"application/octet-stream"}));
        const a=document.createElement("a");a.href=url;a.download=event.name;a.click();window.setTimeout(()=>URL.revokeObjectURL(url),30000);
      }
      break;
    }
    case "browser-result":{
      const overlay=useOverlayStore.getState();
      if(message.text!==undefined&&overlay.browserController==="self"&&message.id===overlay.browserActiveId){
        if(!message.text)useOverlayStore.setState({browserError:"请先选择文字"});
        else void copyToClipboard(message.text).then(ok=>{if(!ok)useOverlayStore.setState({browserError:"请允许访问剪贴板"});});
      }
      if(!message.ok)useOverlayStore.setState({browserError:message.error??"浏览器操作失败"});
      break;
    }
    case "terminal-data":{
      const overlay=useOverlayStore.getState();
      if(overlay.terminalId!==message.id)break;
      const terminalText=(message.reset?message.text:overlay.terminalText+message.text).slice(-262144);
      useOverlayStore.setState({terminalText,termNotice:message.id,terminals:overlay.terminals.map(terminal=>terminal.id===message.id?{...terminal,state:message.state??terminal.state,commandState:message.commandState??terminal.commandState,exitCode:message.exitCode??terminal.exitCode,command:message.command??terminal.command}:terminal)});break;
    }
    case "terminal-output":case "shell-output":
      updateChat({type:"notice",tone:"terminal",text:`${message.name ?? "终端"}\n${message.command??""}\n${message.output??""}`});break;
    case "terminal-start-result":case "terminal-result":case "shell-result":
      notify(message.ok?(message.type==="terminal-start-result"?"终端已启动":"终端操作完成"):`终端操作失败：${message.error??"未知错误"}`);break;
    case "plan-state":useChatStore.setState({plan:message.active,planMarkdown:message.planMarkdown});break;
    case "pending-execution":useChatStore.setState({pendingExecution:message.pending});break;
    case "permission-mode":if(session)useChatStore.setState({session:{...session,permissionMode:message.mode}});break;
    case "error":{
      // 后端切换期这条错误只驱动顶栏公告，不弹长 toast、不进聊天流当噪音。
      if(message.message.includes("切换后端")){
        useNavigationStore.setState({backendSwitchAt:Date.now()});
        promptRejected(message.sessionFile,message.message);
        if(state.bashRunning){useChatStore.setState({bashRunning:false});updateChat({type:"bash",frame:{type:"bash_result",output:message.message,cancelled:false,truncated:false,exitCode:1}});}
        break;
      }
      promptRejected(message.sessionFile,message.message);notify(message.message);if(state.bashRunning){useChatStore.setState({bashRunning:false});updateChat({type:"bash",frame:{type:"bash_result",output:message.message,cancelled:false,truncated:false,exitCode:1}});}if(session)updateChat({type:"notice",tone:"warn",text:message.message});break;}
    case "reload_done":notify("已重载扩展与设置");break;
    case "__dev_reload":if(!import.meta.env.DEV){if(state.chat.streaming)reloadQueued=true;else reloadWhenReady();}break;
  }
}
function windowHasNative(){return "PiMobileAndroid" in window;}
