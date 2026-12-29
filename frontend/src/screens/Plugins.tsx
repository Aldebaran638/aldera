// Plugin center: installed management, official discovery and local bundle import.
import {useCallback,useEffect,useState} from "react";
import {api} from "../store/runtime";
import {useRequest} from "../hooks/useRequest";
import {useRouteState} from "../store/routeSnapshot";
import {notify} from "../store/stores";
import {Button,Input} from "../components/common/Controls";
import {FormField} from "../components/common/FormField";
import {PageInfo} from "../components/common/PageInfo";
import {SegmentedControl} from "../components/common/Atoms";
import {ListRow} from "../components/common/Atoms";
import {StatusBadge} from "../components/common/Status";
import {PluginDetail} from "../components/plugins/PluginDetail";
import {formatBytes,type PluginActionPayload,type PluginCatalogEntry,type PluginDetail as Detail} from "../domain/plugins";
import "./screens.css";
import "../components/plugins/plugins.css";

type Tab="installed"|"discover";
type Loaded={plugins:Detail[];catalog:PluginCatalogEntry[]};
const STATE_TEXT:Record<Detail["state"],string>={disabled:"未启动",starting:"启动中",ready:"运行中",offline:"离线",stopping:"正在停止"};

export default function Plugins(){
  const [revision,setRevision]=useState(0);
  const load=useCallback(async(signal:AbortSignal):Promise<Loaded>=>{
    const [list,catalog]=await Promise.all([api.plugins(signal),api.pluginCatalog(signal)]);
    return {plugins:list.plugins,catalog:catalog.catalog};
  },[]);
  const {data,error,loading}=useRequest(load,revision,true);
  const [tab,setTab]=useRouteState<Tab>("plugins-tab","installed");
  const [busy,setBusy]=useState(false);
  const [selected,setSelected]=useState<string>();
  useEffect(()=>{
    if(selected&&data&&!data.plugins.some(plugin=>plugin.id===selected))setSelected(undefined);
  },[selected,data]);
  useEffect(()=>{
    const changed=()=>setRevision(value=>value+1);
    window.addEventListener("pi-plugins-changed",changed);
    window.addEventListener("online",changed);
    return ()=>{window.removeEventListener("pi-plugins-changed",changed);window.removeEventListener("online",changed);};
  },[]);
  const run=async(payload:PluginActionPayload)=>{
    setBusy(true);
    try{const result=await api.pluginAction(payload);setRevision(value=>value+1);notify(payload.action==="install"?"已安装插件":payload.action==="uninstall"?"已卸载插件":"已更新插件");return !!result.plugin||payload.action!=="install";}
    catch(cause){notify(cause instanceof Error?cause.message:"插件操作失败");return false;}
    finally{setBusy(false);}
  };
  const importFile=async(file:File)=>{
    if(file.size>5_600_000){notify("接入包过大");return;}
    const data=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(",")[1]??"");reader.onerror=()=>reject(reader.error);reader.readAsDataURL(file);});
    await run({action:"install",filename:file.name,data});
  };
  const plugins=data?.plugins??[];
  const catalog=data?.catalog??[];
  const current=selected?plugins.find(item=>item.id===selected):undefined;
  return <section className="screen plugins-screen" style={{fontVariantNumeric:"tabular-nums"}}>
    <header className="screen-head screen-head-row"><h1>插件</h1>
      <PageInfo label="页面说明" title="插件">
        <p>已安装的插件在这里启停、连接服务、查看日志和卸载；卸载会保留数据，外部服务不会被停止。</p>
        <p>安装不等于授权 AI 使用；工具权限仍在插件授权和会话审批里单独决定。</p>
      </PageInfo>
    </header>
    <div className="plugins-import"><FormField label="导入本地接入包" hint="选择本机 plugin 接入包 JSON；只在本机保存，不自动启动。">
      <Input type="file" accept=".json,application/json" aria-label="导入本地接入包" disabled={busy} onChange={event=>{const file=event.target.files?.[0];event.target.value="";if(file)void importFile(file);}}/></FormField></div>
    {error&&<p role="alert" className="error">{error} <Button onClick={()=>setRevision(value=>value+1)}>重试</Button></p>}
    {loading&&!data&&<p className="muted">正在读取…</p>}
    <SegmentedControl label="插件视图" value={tab} onChange={setTab} options={[{value:"installed",text:"已安装",count:plugins.length},{value:"discover",text:"发现",count:catalog.length}]}/>
    {data&&tab==="installed"&&(plugins.length===0
      ?<p className="muted">还没有插件。导入本地接入包，或等待官方接入包发布。</p>
      :<ul className="plugin-list">{plugins.map(plugin=><li key={plugin.id}>
        <ListRow title={plugin.name} subtitle={`${plugin.publisher} · v${plugin.version} · ${plugin.id}`}
          meta={<span className="plugin-row-meta">{formatBytes(plugin.data.bytes)} · {plugin.missingEnvironment.length?`${plugin.missingEnvironment.length} 项待处理`:"环境正常"}</span>}
          right={<StatusBadge tone={plugin.state==="ready"?"ok":plugin.state==="offline"?"err":plugin.state==="disabled"?"muted":"warn"}>{STATE_TEXT[plugin.state]}</StatusBadge>}
          onClick={()=>setSelected(plugin.id)}/>
      </li>)}</ul>)}
    {data&&tab==="discover"&&<ul className="plugin-list">{catalog.map(entry=><li key={entry.id}>
      <ListRow title={entry.name} subtitle={entry.description} meta={<span className="plugin-row-meta">{entry.publisher} · 尚未发布接入包</span>} right={<StatusBadge tone="muted">待发布</StatusBadge>}/>
    </li>)}</ul>}
    {current&&<PluginDetail plugin={current} busy={busy} onClose={()=>setSelected(undefined)} onAction={run}/>}
  </section>;
}
