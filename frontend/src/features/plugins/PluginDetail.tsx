// Plugin detail: declaration, environment gaps, data usage, bounded logs and repair actions.
import {useState} from "react";
import {useAnimatedClose} from "../../hooks/useAnimatedClose";
import {useBackLayer} from "../../ui/overlays/useBackLayer";
import {ModalSheet} from "../../ui/overlays/ModalSheet";
import {Button} from "../../ui/common/Controls";
import {StatusBadge,type StatusTone} from "../../ui/common/Status";
import {Icon} from "../../ui/common/Icon";
import {IconButton} from "../../ui/common/IconButton";
import {formatBytes,type PluginActionPayload,type PluginDetail as Detail} from "../../domain/plugins";
import {PluginConnectForm} from "./PluginConnectForm";
import {usePluginLayout} from "../../store/pluginLayout";

const STATE_LABEL:Record<Detail["state"],string>={disabled:"未启动",starting:"启动中",ready:"运行中",offline:"离线",stopping:"正在停止"};
const STATE_TONE:Record<Detail["state"],StatusTone>={disabled:"muted",starting:"warn",ready:"ok",offline:"err",stopping:"warn"};
const ACTIVITY_KIND:Record<Detail["activity"][number]["kind"],string>={command:"活动命令",approval:"等待审批",stream:"实时连接",takeover:"人工接管",transfer:"文件传输"};
export function PluginDetail({plugin,busy,onClose,onAction}:{plugin:Detail;busy:boolean;onClose:()=>void;onAction:(payload:PluginActionPayload)=>Promise<boolean>}){
  const {closing,requestClose}=useAnimatedClose(onClose);
  const [connect,setConnect]=useState(false);
  const [confirm,setConfirm]=useState<"uninstall"|"clear">();
  const [activityAction,setActivityAction]=useState<"disable"|"uninstall">();
  const prefs=usePluginLayout(state=>state.prefs),order=usePluginLayout(state=>state.order),setPref=usePluginLayout(state=>state.setPref),move=usePluginLayout(state=>state.move);
  const orderedEntries=plugin.entries.map((entry,index)=>({entry,index,key:`${plugin.id}.${entry.id}`}))
    .sort((left,right)=>(order[left.key]??10000+left.index)-(order[right.key]??10000+right.index));
  useBackLayer({when:connect,onClose:()=>setConnect(false)});
  const run=async(payload:PluginActionPayload)=>{
    const ok=await onAction(payload);
    if(ok&&payload.action==="uninstall")requestClose();
    if(ok&&payload.action==="clear-data")setConfirm(undefined);
    return ok;
  };
  const stop=async(kind:"disable"|"uninstall",mode:"safe"|"cancel")=>{
    const ok=await run({action:kind,id:plugin.id,mode});
    if(ok)setActivityAction(undefined);
  };
  const logs=plugin.logs.slice(-20).reverse();
  return <ModalSheet portal open closing={closing} label={`插件 ${plugin.name}`} className="plugin-detail" onClose={requestClose}>
    <header className="plugin-page-head"><strong>{plugin.name} · {plugin.publisher}</strong><IconButton aria-label="关闭插件详情" onClick={requestClose}><Icon slot="ui.x" size={16}/></IconButton></header>
    <div className="plugin-detail-body" style={{fontVariantNumeric:"tabular-nums"}}>
      <div className="plugin-detail-state"><StatusBadge tone={STATE_TONE[plugin.state]}>{STATE_LABEL[plugin.state]}</StatusBadge>
        <span>版本 {plugin.version}</span><span>{plugin.service.mode==="managed"?"平台托管":"连接已有服务"} · {plugin.service.transport==="socket"?"私有 Socket":"认证 HTTP"}</span></div>
      {plugin.missingEnvironment.length>0&&<ul className="plugin-issues" aria-label="缺失环境">{plugin.missingEnvironment.map(item=><li key={item.code}>{item.message}</li>)}</ul>}
      <p className="plugin-detail-meta">数据占用：{formatBytes(plugin.data.bytes)} · {plugin.data.files} 个文件{plugin.remembered?" · 已记住，重启后恢复":""}</p>
      <section className="plugin-section"><h4>权限</h4>{plugin.permissions.length?<div className="plugin-chips">{plugin.permissions.map(item=><span className="plugin-chip" key={item}>{item}</span>)}</div>:<p className="muted">无额外权限</p>}</section>
      <section className="plugin-section"><h4>AI 工具权限</h4>
        {plugin.tools.length===0&&<p className="muted">没有声明 AI 工具</p>}
        {plugin.tools.map(tool=><div key={tool.id} className="plugin-decl-row">
          <div className="plugin-decl"><strong>{tool.id}</strong><span>{tool.description}{tool.permissions.length?` · 需要 ${tool.permissions.join("、")}`:""}</span></div>
          <Button disabled={busy} onClick={()=>void onAction(tool.granted?{action:"revoke-tool",id:plugin.id,tool:tool.id}:{action:"grant-tool",id:plugin.id,tool:tool.id,approved:tool.permissions})}>{tool.granted?"撤销 AI 权限":"允许 AI 使用"}</Button>
        </div>)}
      </section>
      <section className="plugin-section"><h4>页面与快捷入口</h4>
        {plugin.entries.length===0&&<p className="muted">没有声明页面或快捷入口</p>}
        {orderedEntries.map(({entry,index,key})=><div key={entry.id} className="plugin-decl-row">
          <div className="plugin-decl"><strong>{entry.title}</strong><span>{entry.slot} · {entry.id}{entry.granted?" · 已授权":""}</span></div>
          <div className="plugin-decl-controls">
            <Button disabled={busy} onClick={()=>void onAction(entry.granted?{action:"revoke-entry",id:plugin.id,entry:entry.id}:{action:"grant-entry",id:plugin.id,entry:entry.id,approved:entry.permissions})}>{plugin.id==="cockpit"?(entry.granted?"撤销授权":entry.id==="manage"?"允许管理账号和号池":"允许读取额度"):entry.granted?"撤下入口":"显示入口"}</Button>
            <Button disabled={index===0} aria-label={`${entry.title} 上移`} onClick={()=>move(orderedEntries.map(item=>item.key),index,-1)}>上移</Button>
            <Button disabled={index===orderedEntries.length-1} aria-label={`${entry.title} 下移`} onClick={()=>move(orderedEntries.map(item=>item.key),index,1)}>下移</Button>
            <Button disabled={busy} onClick={()=>setPref(key,{hidden:!prefs[key]?.hidden})}>{prefs[key]?.hidden?"显示图标":"隐藏图标"}</Button>
            {entry.slot==="composer"&&<Button disabled={busy} onClick={()=>setPref(key,{plus:!prefs[key]?.plus})}>{prefs[key]?.plus?"放回输入区":"收进加号"}</Button>}
          </div>
        </div>)}
      </section>
      {connect&&plugin.service.mode==="external"&&<PluginConnectForm id={plugin.id} disabled={busy} onSubmit={payload=>void onAction(payload).then(ok=>{if(ok)setConnect(false);})}/>}
      {plugin.activity.length>0&&<div className="plugin-warning" role="status">
        <p>有 {plugin.activity.length} 个进行中的操作：{plugin.activity.map(item=>`${ACTIVITY_KIND[item.kind]} · ${item.label}`).join("、")}。</p>
        <p>停用或卸载会立即拒绝新调用；安全结束会等待已发出操作完成，超时结果未知且不重放；取消会立即中止在途操作并同样不重放。</p>
      </div>}
      {activityAction&&<div className="plugin-actions">
        <Button disabled={busy} onClick={()=>setActivityAction(undefined)}>暂不操作</Button>
        <Button variant="primary" disabled={busy} onClick={()=>void stop(activityAction,"safe")}>安全结束</Button>
        <Button variant="danger" disabled={busy} onClick={()=>void stop(activityAction,"cancel")}>取消进行中的操作</Button>
      </div>}
      <div className="plugin-actions">
        {plugin.actions.map(action=>{
          if(action.kind==="connect")return <Button key={action.kind} disabled={busy} onClick={()=>setConnect(value=>!value)}>{connect?"收起连接表单":action.label}</Button>;
          if(action.kind==="uninstall")return confirm==="uninstall"
            ?<span className="plugin-confirm" key={action.kind}><Button variant="danger" disabled={busy} onClick={()=>void run({action:"uninstall",id:plugin.id,mode:"safe"})}>确认卸载</Button><Button onClick={()=>setConfirm(undefined)}>取消</Button></span>
            :<Button key={action.kind} variant="danger" disabled={busy} onClick={()=>plugin.activity.length?setActivityAction("uninstall"):setConfirm("uninstall")}>{action.label}</Button>;
          if(action.kind==="clear-data")return confirm==="clear"
            ?<span className="plugin-confirm" key={action.kind}><Button variant="danger" disabled={busy} onClick={()=>void run({action:"clear-data",id:plugin.id})}>确认清除数据</Button><Button onClick={()=>setConfirm(undefined)}>取消</Button></span>
            :<Button key={action.kind} variant="danger" disabled={busy} onClick={()=>setConfirm("clear")}>{action.label}</Button>;
          if(action.kind==="disable")return <Button key={action.kind} disabled={busy} onClick={()=>plugin.activity.length?setActivityAction("disable"):void run({action:"disable",id:plugin.id,mode:"safe"})}>{action.label}</Button>;
          const kind=action.kind as "start"|"probe"|"reconnect"|"remember"|"forget";
          return <Button key={action.kind} variant={kind==="start"?"primary":undefined} disabled={busy} onClick={()=>void onAction({action:kind,id:plugin.id})}>{action.label}</Button>;
        })}
      </div>
      <section className="plugin-section"><h4>最近日志</h4>
        {logs.length===0?<p className="muted">暂无运行日志</p>:<ol className="plugin-log">{logs.map((entry,index)=><li key={`${entry.at}:${index}`} data-level={entry.level}><time>{new Date(entry.at).toLocaleString()}</time><span>{entry.message}</span></li>)}</ol>}
      </section>
    </div>
  </ModalSheet>;
}
