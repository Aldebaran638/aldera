import {useCallback,useEffect,useRef,useState,type ChangeEvent} from "react";
import {encodeAttachments,useDragDropFiles} from "../../hooks/useDragDropFiles";
import {matchShortcut,type ShortcutId} from "../../domain/shortcuts";
import {bindings as currentBindings} from "../../store/shortcuts";
import {motionTokens} from "../../theme/motionTokens";
import {checkDelivery,discardDelivery,retryDelivery,useDelivery} from "../../store/delivery";
import {send,submitPrompt,refreshSession,api} from "../../store/runtime";
import {notify,readDraft,setDraft,useAuthStore,useChatStore,useComposerStore,useOverlayStore} from "../../store/stores";
import {useInputHistory,type InputHistoryEntry} from "./useInputHistory";
import {Icon} from "../../ui/common/Icon";
import {IconButton} from "../../ui/common/IconButton";
import {StatusBadge,StatusDot} from "../../ui/common/Status";
import {PullUpTray} from "../../ui/overlays/PullUpTray";
import {ScreenLayer} from "../../ui/overlays/ScreenLayer";
import {useBackLayer} from "../../ui/overlays/useBackLayer";
import {ModelsPopup,PermissionPopup,permissionModes} from "./Popups";
import {QueueDock} from "./QueueDock";
import {Effort,ThinkPicker,clampLevel} from "./ThinkPicker";
import {ModelMark} from "./ModelPicker";
import {TerminalPopup} from "./TerminalPopup";
import {SkillPicker,type SkillChoice} from "./SkillPicker";
import {PluginSlot,usePluginEntries} from "../plugins/PluginEntries";
import {AttachmentStrip} from "./AttachmentStrip";
import "./composer.css";

type Popup="files"|"model"|"perm"|"think"|"terminal"|"more";

/** The @ being typed right before the caret. Only at a word start, so mail addresses and paths stay text. */
function findAt(value:string,caret:number):{start:number;query:string}|undefined{
  const match=/@([^\s@]*)$/.exec(value.slice(0,caret));
  if(!match)return undefined;
  const start=caret-match[0].length;
  if(start>0&&!/\s/.test(value[start-1]??""))return undefined;
  return {start,query:match[1]??""};
}
export function Composer({sessionFile,terminal}:{sessionFile:string;terminal?:(id:string)=>void}){
  const [popup,setPopup]=useState<Popup>(), [closing,setClosing]=useState(false);
  const [thinkTier,setThinkTier]=useState<number>();
  // 关弹层也走动画：先挂 .closing 播退场（--dur-exit），再真正卸载
  const exitTimer=useRef<ReturnType<typeof setTimeout>>(undefined);
  const close=useCallback(()=>{
    clearTimeout(exitTimer.current);
    setClosing(true);
    exitTimer.current=setTimeout(()=>{setPopup(undefined);setClosing(false);},motionTokens().exit);
  },[]);
  useEffect(()=>()=>clearTimeout(exitTimer.current),[]);
  const pending=useDelivery(s=>s[sessionFile]);
  const draft=useComposerStore(s=>s.drafts[sessionFile]);
  const session=useChatStore(s=>s.session),chat=useChatStore(s=>s.chat),plan=useChatStore(s=>s.plan),sentCount=useChatStore(s=>s.sent);
  const bangRunning=useChatStore(s=>s.bashRunning),connection=useAuthStore(s=>s.connection),terminals=useOverlayStore(s=>s.terminals);
  const composerEntries=usePluginEntries("composer");
  const input=useRef<HTMLTextAreaElement>(null),root=useRef<HTMLElement>(null),imagePicker=useRef<HTMLInputElement>(null),videoPicker=useRef<HTMLInputElement>(null),filePicker=useRef<HTMLInputElement>(null);
  const busy=bangRunning||chat.streaming||!!session?.streaming||!!session?.compacting;
  const ready=!!draft&&(!!draft.text.trim()||draft.files.length>0);
  const permission=session?.permissionMode??"ask", effort=clampLevel(session?.thinkingLevel??"off",session?.model);
  const available=connection==="online";
  const update=(next:Parameters<typeof setDraft>[1])=>setDraft(sessionFile,next);
  // 输入历史来自当前会话服务端分支：旧消息、其他客户端发的消息也能翻到，刷新后不丢。
  const [inputHistory,setInputHistory]=useState<InputHistoryEntry[]>([]);
  const userCount=chat.items.filter(item=>item.kind==="user").length;
  useEffect(()=>{
    let stopped=false;
    setInputHistory([]);
    void Promise.resolve().then(()=>api.inputHistory(sessionFile)).then(result=>{if(!stopped)setInputHistory(result.entries);},()=>{});
    return()=>{stopped=true;};
  },[sessionFile,sentCount,userCount]);
  const history=useInputHistory({entries:inputHistory,sessionFile,text:draft?.text??"",bang:draft?.bang??0,sent:sentCount,textarea:input,update});
  // @ opens the Skill panel; the list comes from this session's own catalog, nothing new on the wire.
  const [at,setAt]=useState<{start:number;query:string}>(),[atActive,setAtActive]=useState(0),[choices,setChoices]=useState<SkillChoice[]>([]);
  const loadedSkills=useRef(false);
  const loadSkills=useCallback(async()=>{
    if(loadedSkills.current)return;
    loadedSkills.current=true;
    try{
      const view=await api.sessionTools(sessionFile);
      setChoices((view.skills?.skills??[]).map(skill=>({name:skill.name,description:skill.description})));
    }catch{setChoices([]);}
  },[sessionFile]);
  const shown=at?choices.filter(choice=>choice.name.toLowerCase().includes(at.query.toLowerCase())).slice(0,8):[];
  useBackLayer({when:!!at,onClose:()=>setAt(undefined)});
  const onDraftChange=(event:ChangeEvent<HTMLTextAreaElement>) =>{
    const value=event.target.value;
    update({text:value});
    const found=findAt(value,event.target.selectionStart??value.length);
    setAt(found);
    if(found){setAtActive(0);void loadSkills();}
  };
  // Insert the skill command where the @ sits; the caret stays right after it.
  const pickSkill=(name:string)=>{
    const value=draft?.text??"";
    // The caret can be reset by a re-render, so the @ recorded when the panel opened decides the range.
    const found=at;
    if(!found){setAt(undefined);return;}
    const end=found.start+1+found.query.length;
    const command=`/skill:${name} `;
    update({text:`${value.slice(0,found.start)}${command}${value.slice(end)}`});
    setAt(undefined);
    requestAnimationFrame(()=>{
      const element=input.current;
      if(!element)return;
      const position=found.start+command.length;
      element.focus();
      element.setSelectionRange(position,position);
    });
  };
  const add=useCallback((files:File[])=>void encodeAttachments(files,notify).then(newFiles=>{
    const old=readDraft(sessionFile);setDraft(sessionFile,{files:[...old.files,...newFiles]});
  }),[sessionFile]);
  const dragging=useDragDropFiles(add);
  useEffect(()=>{if(!terminal&&popup==="terminal")close();},[terminal,popup,close]);
  // drift 是「会话文件尾 id ≠ 内存尾 id」，切档/改权限这类会写会话文件的操作会在写入瞬间
  // 报一次假漂移，这一行就连带闪一下（刷新图标还变黄）。确认 450ms 仍在才显示：真漂移照旧提示，
  // 写入竞态里的假信号就过去了。
  const driftNow=!!session?.drift;
  const [driftShown,setDriftShown]=useState(driftNow);
  useEffect(()=>{
    // 两个方向都要迟滞：真漂移要确认 450ms 才亮，亮着的时候抖一下 false 也要撑 600ms 才收，
    // 否则一次切档的写入窗口就能让整行高度 0↔44 弹一下。
    const timer=setTimeout(()=>setDriftShown(driftNow),driftNow?450:600);
    return()=>clearTimeout(timer);
  },[driftNow]);
  // 刷新/压缩/转向/排队这一行按需出现，出现和消失都走动画（和聊天区同一套入场节奏）
  const showAdv=busy||driftShown||(session?.contextUsage?.percent??0)>75;
  const [advMounted,setAdvMounted]=useState(showAdv);
  const [advClosing,setAdvClosing]=useState(false);
  useEffect(()=>{
    if(showAdv){setAdvMounted(true);setAdvClosing(false);return;}
    if(!advMounted)return;
    setAdvClosing(true);
    const timer=setTimeout(()=>{setAdvMounted(false);setAdvClosing(false);},motionTokens().exit);
    return()=>clearTimeout(timer);
  },[showAdv,advMounted]);
  // 点弹层以外的任何地方都收起（含输入框和工具行）：判据是"点在不在 .pull-tray 里"，
  // 而不是"点在不在输入区里"——后者会让点输入框时弹层赖着不走。
  useEffect(()=>{
    const outside=(event:PointerEvent)=>{
      const target=event.target;
      if(!popup||!(target instanceof Element))return;
      if(target.closest(".pull-tray"))return;
      close();
    };
    document.addEventListener("pointerdown",outside);
    return()=>document.removeEventListener("pointerdown",outside);
  },[close,popup]);
  // 全局快捷键（暂停 / 权限轮换 / 计划模式 / 刷新）全部来自可配置绑定表，键位在设置页改。
  // 挂在 document 上：焦点在输入框里也要能按。发送类绑定留在输入框里处理。
  useEffect(()=>{
    const global:ShortcutId[]=["abort","cyclePermission","togglePlan","refresh"];
    const keys=(event:KeyboardEvent)=>{
      const target=event.target;
      const editing=target instanceof HTMLElement&&target.id!=="chat-input"&&(target.tagName==="INPUT"||target.tagName==="TEXTAREA"||target.isContentEditable);
      if(editing)return;
      const id=matchShortcut(event,currentBindings(),global);
      if(!id)return;
      const overlay=useOverlayStore.getState();
      const live=useChatStore.getState();
      if(id==="abort"){
        if(overlay.dialog||overlay.image)return;
        if(!(live.bashRunning||live.chat.streaming||live.session?.streaming||live.session?.compacting))return;
        event.preventDefault();send({type:live.bashRunning?"bash_abort":"abort"});return;
      }
      event.preventDefault();
      if(id==="cyclePermission"){
        const current=live.session?.permissionMode??"ask";
        const index=permissionModes.indexOf(current);
        send({type:"permission-mode",mode:permissionModes[(index+1)%permissionModes.length]??"ask"});return;
      }
      if(id==="togglePlan"){send({type:"plan-mode"});return;}
      refreshSession();
    };
    document.addEventListener("keydown",keys);
    return()=>document.removeEventListener("keydown",keys);
  },[close,popup]);
  const toggle=(name:Popup)=>{
    clearTimeout(exitTimer.current);setClosing(false);
    if(popup===name){close();return;}
    if(name==="model")send({type:"model-catalog"});
    setPopup(name);
  };
  // 送达复核条：状态出现时展开、清除时先收起再卸载（和高级操作行同一套节奏），不硬切高度。
  const deliveryShown=!!pending&&pending.state!=="saving"&&pending.state!=="sending";
  const [deliveryMounted,setDeliveryMounted]=useState(deliveryShown);
  const [deliveryClosing,setDeliveryClosing]=useState(false);
  useEffect(()=>{
    if(deliveryShown){setDeliveryMounted(true);setDeliveryClosing(false);return;}
    if(!deliveryMounted)return;
    setDeliveryClosing(true);
    const timer=setTimeout(()=>{setDeliveryMounted(false);setDeliveryClosing(false);},motionTokens().exit);
    return()=>clearTimeout(timer);
  },[deliveryShown,deliveryMounted]);
  const sendOrStop=()=>{if(busy)send({type:bangRunning?"bash_abort":"abort"});else{history.reset();submitPrompt(sessionFile);}};
  if(!draft)return null;
  return <footer className={`composer mode-${draft.bang}`} ref={root}>
    <div className="composer-inner read-width">
      {deliveryMounted&&pending&&<div className={`delivery-wrap${deliveryClosing?" closing":""}`}><div className="delivery-slot"><div role="status" className={`delivery-bar tone-${pending.state==="checking"?"active":pending.state==="missing"?"err":"warn"}`}>
        <StatusDot tone={pending.state==="checking"?"active":pending.state==="missing"?"err":"warn"} pulse={pending.state==="checking"}/>
        <span className="delivery-copy"><strong>{pending.state==="checking"?"正在核对送达状态":pending.state==="missing"?"未查到送达记录":"送达情况未知"}</strong><small>{pending.input.text.slice(0,24)}{pending.input.files.length?`（${pending.input.files.length} 个附件）`:""}</small></span>
        <StatusBadge tone={pending.state==="checking"?"active":pending.state==="missing"?"err":"warn"}>{pending.state==="checking"?"查询中":pending.state==="missing"?"待处理":"已保留"}</StatusBadge>
        <span className="delivery-actions">
          {pending.state==="unknown"&&<button className="ui-btn" onClick={()=>checkDelivery(sessionFile,send)}>核对状态</button>}
          {pending.state==="missing"&&<><button className="ui-btn" onClick={()=>retryDelivery(sessionFile,send)}>重试原消息</button><button className="ui-btn" onClick={()=>discardDelivery(sessionFile)}>取消待发</button></>}
        </span>
      </div></div></div>}
      <QueueDock queue={chat.queue} sessionFile={sessionFile} canSend={!chat.streaming && !session?.compacting}/>
      {advMounted&&<div className={`composer-adv ${advClosing?"out":"in"}`} id="composer-adv" data-reason={busy?"busy":driftShown?"drift":"context"} aria-hidden={advClosing||undefined}>
        <button className={`adv-btn${driftShown?" drift":""}`} id="btn-refresh" title="从会话文件刷新状态 (Alt+R)" aria-label="刷新" onClick={refreshSession}><Icon slot="refresh"/></button>
        <button className={`adv-btn${session?.compacting?" busy":""}`} id="btn-compact" title="压缩上下文" aria-label="压缩上下文" onClick={()=>send({type:session?.compacting?"abort":"compact"})}><Icon slot="compact"/></button>
        {chat.streaming&&<><button className="adv-btn" id="btn-steer" aria-label="转向当前回合" title="插入当前回合 (Ctrl+Shift+Enter)" disabled={!ready} onClick={()=>submitPrompt(sessionFile,"steer")}><Icon slot="steer"/></button><button className="adv-btn" id="btn-queue" aria-label="排队为跟进消息" title="排队为跟进消息 (Ctrl+Enter)" disabled={!ready} onClick={()=>submitPrompt(sessionFile,"followUp")}><Icon slot="queue"/></button></>}
      </div>}
      {!!draft.files.length&&<AttachmentStrip files={draft.files} onRemove={index=>update({files:draft.files.filter((_x,i)=>index!==i)})}/>}
      <div className="composer-main">
        {at&&<SkillPicker choices={shown} active={Math.min(atActive,Math.max(shown.length-1,0))} onPick={pickSkill}/>}
        <div className="ct-cell"><button className="attach-btn" id="btn-attach" aria-label="附加文件" aria-expanded={popup==="files"} onClick={()=>toggle("files")}><Icon slot="ui.attach" size={22}/></button>
        </div>
        <input ref={imagePicker} type="file" hidden multiple accept="image/*" onChange={event=>{add([...event.target.files??[]]);event.target.value="";}}/>
        <input ref={videoPicker} type="file" hidden multiple accept="video/*" onChange={event=>{add([...event.target.files??[]]);event.target.value="";}}/>
        <input ref={filePicker} type="file" hidden multiple onChange={event=>{add([...event.target.files??[]]);event.target.value="";}}/>
        <textarea ref={input} id="chat-input" rows={1} aria-label="消息输入" value={draft.text} onChange={onDraftChange}
          onPaste={event=>{const files=[...event.clipboardData.files];if(files.length){event.preventDefault();add(files);}}}
          onKeyDown={event=>{
            // While the @ panel is open it owns the arrows and Enter; back is handled by the back stack.
            if(at){
              if(event.key==="ArrowDown"||event.key==="ArrowUp"){
                event.preventDefault();
                const size=Math.max(shown.length,1);
                setAtActive(value=>event.key==="ArrowDown"?(value+1)%size:(value-1+size)%size);
                return;
              }
              if(event.key==="Enter"&&!event.nativeEvent.isComposing){
                event.preventDefault();
                const choice=shown[Math.min(atActive,shown.length-1)];
                if(choice)pickSkill(choice.name);
                return;
              }
            }
            // @ 面板关闭时，上下键先交给终端式输入历史；历史没消费才继续走普通按键。
            if(history.onKeyDown(event))return;
            // 光标在最前面时按 ! 直接切指令模式（0→1→2→0），字符本身不插入
            if(event.key==="!"&&!event.ctrlKey&&!event.metaKey&&!event.altKey&&input.current?.selectionStart===0&&input.current.selectionEnd===0){
              event.preventDefault();update({bang:draft.bang===0?1:draft.bang===1?2:0});return;
            }
            if(event.nativeEvent.isComposing)return;
            const send=matchShortcut(event,currentBindings(),["steerSend","queueSend"]);
            if(!send)return;
            event.preventDefault();
            if(!available||!ready||session?.compacting)return;
            // 生成中：排队发送绑到 followUp，插入当前回合绑到 steer；空闲时两者都是普通发送
            history.reset();
            if(busy)submitPrompt(sessionFile,send==="steerSend"?"steer":"followUp");
            else submitPrompt(sessionFile);
          }}/>
        <button id="btn-send" className={`send-btn${busy?" is-stop":ready?" ready":""}`} aria-label={bangRunning?"停止指令":session?.compacting?"取消压缩":busy?"停止生成":"发送"} disabled={!available||!busy&&!ready} onClick={sendOrStop}><Icon slot={busy?"stop":"send"} size={22}/></button>
      </div>
      <div className="composer-tools">
        <button className={`ct-btn bang mode-${draft.bang}`} id="btn-bang" aria-label="切换指令模式" title="指令模式：! 输出喂模型 / !! 只记日志" onClick={()=>{update({bang:draft.bang===0?1:draft.bang===1?2:0});input.current?.focus();}}><Icon slot={`bang.m${draft.bang}`}/></button>
        <button className="ct-btn plan-btn" id="btn-plan" aria-label="计划模式" aria-pressed={plan} title="计划模式 (Alt+P)" onClick={()=>send({type:"plan-mode"})}><Icon slot={plan?"ui.planOn":"ui.planOff"}/></button>
        {composerEntries.length>0&&<span className="plugin-narrow-only"><div className="ct-cell"><button className="ct-btn" id="btn-more" aria-label="更多功能" aria-expanded={popup==="more"} onClick={()=>toggle("more")}><Icon slot="ui.plus"/></button></div></span>}
        <span className="plugin-wide-only"><PluginSlot slot="composer" iconOnly className="ct-btn plugin-slot-btn" terminal={terminal&&(
          <div className="ct-cell"><button className="ct-btn" id="btn-terminals" aria-label="持久终端" aria-expanded={popup==="terminal"} onClick={()=>toggle("terminal")}><Icon slot="terminal"/>{terminals.length>0&&<small>{terminals.length}</small>}</button></div>
        )}/></span>
        <span className="spacer"/>
        <div className="ct-cell"><button className="ct-btn" id="btn-perm" aria-label="权限模式" aria-expanded={popup==="perm"} title="权限模式 (Shift+Tab 轮换)" onClick={()=>toggle("perm")}><span className="perm-ic"><Icon slot={`permModes.${permission}`} className="ic on"/></span></button></div>
        <div className="ct-cell model-cell"><button className="ct-btn" id="btn-model" aria-label="模型" aria-expanded={popup==="model"} onClick={()=>toggle("model")}><ModelMark model={session?.model}/><span className="ct-caption" id="model-btn-label">{session?.model?.name??"模型"}</span></button></div>
        <div className="ct-cell"><button className="ct-btn" id="btn-think" aria-label="思考强度" aria-expanded={popup==="think"} onClick={()=>toggle("think")}><Effort level={effort} tierFloat={thinkTier} model={session?.model}/></button></div>
      </div>
    </div>
    {/* 弹层统一挂在这一层：containing block 固定为输入区宽度，不与按钮格子的定位纠缠 */}
    <div className="composer-popups">
      {popup==="files"&&<PullUpTray className="file-chooser" closing={closing} onClose={close} label="添加附件"><div className="pop-body"><button className="popover-row" onClick={()=>{imagePicker.current?.click();close();}}><Icon slot="ui.image"/>图片 · 相机 / 相册</button><button className="popover-row" onClick={()=>{videoPicker.current?.click();close();}}><Icon slot="file.video"/>视频 · 相册</button><button className="popover-row" onClick={()=>{filePicker.current?.click();close();}}><Icon slot="ui.doc"/>浏览设备文件</button><PluginSlot slot="plus" className="popover-row plugin-slot-plus" terminal={terminal&&<button className="popover-row" onClick={()=>toggle("terminal")}><Icon slot="terminal"/>持久终端</button>}/></div></PullUpTray>}
      {popup==="more"&&<PullUpTray className="ct-more" closing={closing} onClose={close} label="更多功能"><div className="pop-body"><PluginSlot slot="composer" className="popover-row plugin-slot-plus" terminal={terminal&&<button className="popover-row" onClick={()=>toggle("terminal")}><Icon slot="terminal"/>持久终端</button>}/></div></PullUpTray>}
      {terminal&&popup==="terminal"&&<TerminalPopup closing={closing} onClose={close} onSelect={id=>{
        close();
        terminal(id);
      }}/>}
      {popup==="perm"&&<PermissionPopup current={permission} close={close} closing={closing}/>}
      {popup==="model"&&<ModelsPopup closing={closing} close={close}/>}
      {popup==="think"&&<ThinkPicker level={effort} model={session?.model} close={close} closing={closing} onPreviewTier={setThinkTier}/>}
    </div>
    {dragging&&<ScreenLayer className="drop-veil" role="status"><Icon slot="ui.attach"/>松开以添加文件</ScreenLayer>}
  </footer>;
}
