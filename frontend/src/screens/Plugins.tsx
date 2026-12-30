// Plugin center: installed management, signed/local installation board and local bundle import.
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
import {PageStage} from "../components/layout/PageStage";
import {formatBytes,type PluginActionPayload,type PluginCatalogEntry,type LocalPluginCatalogEntry,type ReleaseReview,type PluginDetail as Detail} from "../domain/plugins";
import "./screens.css";
import "../components/plugins/plugins.css";

type Tab="installed"|"discover";
type Loaded={plugins:Detail[];catalog?:PluginCatalogEntry[];catalogError:boolean;local?:LocalPluginCatalogEntry[];localError:boolean};
const STATE_TEXT:Record<Detail["state"],string>={disabled:"未启动",starting:"启动中",ready:"运行中",offline:"离线",stopping:"正在停止"};

export default function Plugins(){
  const [revision,setRevision]=useState(0);
  const load=useCallback(async(signal:AbortSignal):Promise<Loaded>=>{
    const [list,catalog,local]=await Promise.allSettled([api.plugins(signal),api.pluginCatalog(signal),api.localPluginCatalog(signal)]);
    if(list.status==="rejected")throw list.reason;
    return {plugins:list.value.plugins,catalogError:catalog.status==="rejected",catalog:catalog.status==="fulfilled"?catalog.value.catalog:undefined,
      localError:local.status==="rejected",local:local.status==="fulfilled"?local.value.packages:undefined};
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
    try{const result=await api.pluginAction(payload);setRevision(value=>value+1);notify(payload.action==="install"||payload.action==="catalog-install"||payload.action==="local-install"?"已安装插件":payload.action==="uninstall"?"已卸载插件":"已更新插件");return payload.action==="install"||payload.action==="catalog-install"||payload.action==="local-install"?!!result.plugin:true;}
    catch(cause){notify(cause instanceof Error?cause.message:"插件操作失败");return false;}
    finally{setBusy(false);}
  };
  const importFile=async(file:File)=>{
    if(file.size>5_600_000){notify("接入包过大");return;}
    const data=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(",")[1]??"");reader.onerror=()=>reject(reader.error);reader.readAsDataURL(file);});
    await run({action:"install",filename:file.name,data});
  };
  const [review,setReview]=useState<ReleaseReview&{rollback:boolean}>();
  const inspect=async(id:string,rollback:boolean,digest?:string)=>{
    setBusy(true);
    try{setReview({...await api.reviewRelease(id,rollback,digest),rollback});}
    catch{notify("无法核验版本，请刷新后重试");}
    finally{setBusy(false);}
  };
  const plugins=data?.plugins??[];
  const catalog=data?.catalog??[];
  const local=data?.local??[];
  const current=selected?plugins.find(item=>item.id===selected):undefined;
  const officialReady=catalog.filter(entry=>entry.status==="available").length;
  const officialDigests=new Set(catalog.filter(entry=>entry.status==="available"&&entry.sha256).map(entry=>`${entry.id}:${entry.sha256}`));
  const localEntries=local.filter(entry=>!(entry.status==="available"&&entry.sha256&&officialDigests.has(`${entry.id}:${entry.sha256}`)));
  const localMerged=local.length-localEntries.length;
  const showLocal=!!data?.localError||!data?.local||localEntries.length>0;
  const localInstalled=localEntries.filter(entry=>entry.status==="available"&&plugins.some(plugin=>plugin.id===entry.id&&plugin.digest===entry.sha256)).length;
  const localInstallable=localEntries.filter(entry=>entry.status==="available"&&!plugins.some(plugin=>plugin.id===entry.id)).length;
  return <PageStage id="screen-plugins"><section className="screen plugins-screen" style={{fontVariantNumeric:"tabular-nums"}}>
    <header className="screen-head screen-head-row"><h1>插件</h1>
      <PageInfo label="页面说明" title="插件">
        <p>已安装的插件在这里启停、连接服务、查看日志和卸载；卸载会保留数据，外部服务不会被停止。安装不等于授权 AI 使用；工具权限仍在插件授权和会话审批里单独决定。</p>
        <p>「发现」页列出官方签名目录与本地检出包。官方只允许通过平台公钥校验的发布包；本地只读取当前仓库 apps/*/aldera 的有效接入包。本地包与官方发布摘要一致时合并到官方栏；源码领先、缺源码或损坏时单独显示。</p>
        <p>安装只保存接入包并展示环境要求，不会自动连接服务、启用插件，也不会授予页面或 AI 权限。</p>
      </PageInfo>
    </header>
    {error&&<p role="alert" className="error">{error} <Button onClick={()=>setRevision(value=>value+1)}>重试</Button></p>}
    {loading&&!data&&<p className="muted">正在读取…</p>}
    <SegmentedControl label="插件视图" value={tab} onChange={setTab} options={[{value:"installed",text:"已安装",count:plugins.length},{value:"discover",text:"发现",count:catalog.length+localEntries.length}]}/>
    {tab==="installed"&&<div className="plugins-import"><FormField label="导入本地接入包" hint="选择本机 plugin 接入包 JSON；只在本机保存，不自动启动。">
      <Input type="file" accept=".json,application/json" aria-label="导入本地接入包" disabled={busy} onChange={event=>{const file=event.target.files?.[0];event.target.value="";if(file)void importFile(file);}}/></FormField></div>}
    {data&&tab==="installed"&&(plugins.length===0
      ?<p className="muted">还没有插件。导入本地接入包，或等待官方接入包发布。</p>
      :<ul className="plugin-list">{plugins.map(plugin=><li key={plugin.id}>
        <ListRow title={plugin.name} subtitle={`${plugin.publisher} · v${plugin.version} · ${plugin.id}`}
          meta={<span className="plugin-row-meta">{formatBytes(plugin.data.bytes)} · {plugin.missingEnvironment.length?`${plugin.missingEnvironment.length} 项待处理`:"环境正常"}</span>}
          right={<StatusBadge tone={plugin.state==="ready"?"ok":plugin.state==="offline"?"err":plugin.state==="disabled"?"muted":"warn"}>{STATE_TEXT[plugin.state]}</StatusBadge>}
          onClick={()=>setSelected(plugin.id)}/>
      </li>)}</ul>)}
    {data&&tab==="discover"&&<div className={`plugin-board${showLocal?"":" plugin-board-single"}`}>
      <section className="plugin-board-section" aria-label="官方签名目录">
        <header className="plugin-board-head"><h2>官方签名</h2><span className="plugin-board-count">{officialReady} 个可安装{catalog.length>officialReady?` · ${catalog.length-officialReady} 个未发布`:""}</span></header>
        {data.catalogError&&<p role="alert" className="plugin-board-alert">官方目录不可用或校验失败 <Button onClick={()=>setRevision(value=>value+1)}>重试</Button></p>}
        {!data.catalogError&&!data.catalog&&<p className="plugin-board-empty">正在读取…</p>}
        {data.catalog&&<ul className="plugin-board-list">{catalog.map(entry=>{
          const installed=plugins.find(item=>item.id===entry.id),digest=entry.sha256,req=entry.requirements??[];
          const current=!!digest&&installed?.digest===digest,fromOther=!!installed&&!current;
          return <li className="plugin-board-card" key={entry.id}>
            <div className="plugin-card-main">
              <div className="plugin-card-title"><strong>{entry.name}</strong>{entry.version&&<span>v{entry.version}</span>}</div>
              <p className="plugin-card-desc">{entry.description}</p>
              {req.length>0&&<p className="plugin-card-req">环境：{req.join(" · ")}</p>}
              <p className="plugin-card-meta">{entry.publisher}</p>
            </div>
            <div className="plugin-card-action">{!digest?<StatusBadge tone="muted">待发布</StatusBadge>:current?<StatusBadge tone="ok">已安装</StatusBadge>:fromOther?<StatusBadge tone="warn">已安装其他版本</StatusBadge>:<Button disabled={busy} onClick={()=>void run({action:"catalog-install",id:entry.id,digest})}>安装</Button>}</div>
          </li>;
        })}</ul>}
        {localMerged>0&&<p className="plugin-board-note">本地源码中的 {localMerged} 个接入包与官方签名版本一致，已合并到上方。</p>}
      </section>
      {showLocal&&<section className="plugin-board-section" aria-label="本地插件包">
        <header className="plugin-board-head"><h2>本地插件包</h2><span className="plugin-board-count">{localInstallable} 个可安装{localInstalled>0?` · ${localInstalled} 个已安装`:""}</span></header>
        {data.localError&&<p role="alert" className="plugin-board-alert">本地插件目录读取失败 <Button onClick={()=>setRevision(value=>value+1)}>重试</Button></p>}
        {!data.localError&&!data.local&&<p className="plugin-board-empty">正在读取…</p>}
        {data.local&&<ul className="plugin-board-list">{localEntries.map(entry=>{
          const installed=plugins.find(item=>item.id===entry.id),req=entry.requirements;
          const current=!!entry.sha256&&installed?.digest===entry.sha256;
          const action=entry.status==="missing"?<StatusBadge tone="muted">需获取插件</StatusBadge>:
            entry.status==="invalid"?<StatusBadge tone="err">本地包不可用</StatusBadge>:
            current?<StatusBadge tone="ok">已安装</StatusBadge>:
            installed?<StatusBadge tone="warn">已安装其他版本</StatusBadge>:
            <Button disabled={busy||!entry.sha256} onClick={()=>entry.sha256&&void run({action:"local-install",id:entry.id,digest:entry.sha256})}>安装</Button>;
          return <li className="plugin-board-card" key={entry.id}>
            <div className="plugin-card-main">
              <div className="plugin-card-title"><strong>{entry.name}</strong>{entry.version&&<span>v{entry.version}</span>}</div>
              <p className="plugin-card-desc">{entry.description}</p>
              {req.length>0&&<p className="plugin-card-req">环境：{req.join(" · ")}</p>}
              <p className="plugin-card-meta">{entry.publisher} · {entry.source}</p>
            </div>
            <div className="plugin-card-action">{action}</div>
          </li>;
        })}</ul>}
      </section>}
    </div>}
    {data&&tab==="installed"&&plugins.map(item=>{
      const next=catalog.find(entry=>entry.id===item.id&&entry.publisher===item.publisher)?.sha256;
      if(!item.previous&&(!next||next===item.digest))return null;
      const pending=review?.id===item.id&&review.expected===item.digest?review:undefined;
      return <section className="plugin-section" key={item.id}>
        <h4>{item.name} · 版本切换</h4>
        {item.state!=="disabled"?<p>请先在详情中安全停用插件。</p>:pending?<div className="plugin-warning">
          <p>切换到 {pending.version}，保留当前数据。切换后需重新启动或连接。</p>
          {pending.added.length>0&&<p>新增权限：{pending.added.join("、")}。不会自动授予 AI 或页面。</p>}
          <div className="plugin-actions"><Button disabled={busy} onClick={()=>setReview(undefined)}>取消</Button>
            <Button disabled={busy} onClick={()=>void run({action:"switch-release",id:item.id,expected:item.digest,digest:pending.digest,rollback:pending.rollback,approved:pending.added}).then(ok=>{if(ok)setReview(undefined);})}>{pending.added.length?"批准新增权限并切换":"确认切换"}</Button>
          </div></div>:<div className="plugin-actions">
          {next&&next!==item.digest&&<Button disabled={busy} onClick={()=>void inspect(item.id,false,next)}>检查更新</Button>}
          {item.previous&&<Button disabled={busy} onClick={()=>void inspect(item.id,true)}>回退至 {item.previous}</Button>}
        </div>}
      </section>;
    })}
    {current&&<PluginDetail plugin={current} busy={busy} onClose={()=>setSelected(undefined)} onAction={run}/>}
  </section></PageStage>;
}
