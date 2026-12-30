import {lazy,Suspense,useCallback,useEffect,useRef,useState} from "react";
import {api,navigate} from "../store/runtime";
import {useAuthStore} from "../store/stores";
import {SidebarSection} from "../components/navigation/SidebarLists";
import {Button} from "../components/common/Controls";
import {Icon} from "../components/common/Icon";
import {PluginSlot} from "../components/plugins/PluginEntries";
import type {PluginEntry} from "../domain/plugins";
import {PageStage} from "../components/layout/PageStage";
import {GROUP_TITLES,nativeApps,type NativeApp,type NativeAppGroup} from "../native/registry";

export interface ApplicationsState {
  entries?: PluginEntry[];
  apps: NativeApp[] | undefined;
  /** True when the last attempt failed; the previous list stays visible instead of vanishing. */
  failed: boolean;
  /** True once a response (even an empty one) has arrived, so "nothing" can be told from "not yet". */
  loaded: boolean;
  retry: () => void;
}

export function useApplications():ApplicationsState{
  const token=useAuthStore(s=>s.token),online=useAuthStore(s=>s.connection==="online");
  const [catalog,setCatalog]=useState<{token:string;apps:string[];entries?:PluginEntry[];failed?:boolean}>();
  const [attempt,setAttempt]=useState(0);
  const inflight=useRef<AbortController|undefined>(undefined);
  const retry=useCallback(()=>setAttempt(value=>value+1),[]);
  const load=useCallback((force:boolean)=>{
    if(!token||!online)return;
    // Swiping between apps fires visibility twice; one request at a time is enough.
    if(!force&&inflight.current&&!inflight.current.signal.aborted)return;
    inflight.current?.abort();
    const controller=new AbortController();
    inflight.current=controller;
    const settle=()=>{ if(inflight.current===controller)inflight.current=undefined; };
    void api.apps(controller.signal).then(({apps,entries})=>{
      settle();
      if(!controller.signal.aborted)setCatalog({token,apps,entries});
    }).catch(()=>{
      settle();
      if(controller.signal.aborted)return;
      // A failed request is not "no apps": keep what we had and offer a retry.
      setCatalog(current=>current&&current.token===token?{...current,failed:true}:{token,apps:[],failed:true});
    });
  },[token,online]);
  useEffect(()=>{ load(true); return ()=>inflight.current?.abort(); },[load,attempt]);
  // Plugin grants and enable/disable changes arrive from other clients through WS.
  useEffect(()=>{
    const changed=()=>load(true);
    window.addEventListener("pi-plugins-changed",changed);
    return ()=>window.removeEventListener("pi-plugins-changed",changed);
  },[load]);
  // Coming back from the background is exactly when the list used to be missing.
  useEffect(()=>{
    const onVisible=()=>{ if(document.visibilityState==="visible")load(false); };
    const onOnline=()=>load(false);
    document.addEventListener("visibilitychange",onVisible);
    window.addEventListener("online",onOnline);
    return ()=>{document.removeEventListener("visibilitychange",onVisible);window.removeEventListener("online",onOnline);};
  },[load]);
  const usable=catalog?.token===token?catalog:undefined;
  return {apps:usable?nativeApps.filter(app=>usable.apps.includes(app.screen)):undefined,
    entries:usable?.entries,failed:usable?.failed===true,loaded:usable!==undefined,retry};
}

type Props={apps:ApplicationsState};
export function AppLinks({apps}:Props){
  // 应用收进与最近会话、活跃目录同一套折叠里，默认收起，不再白占七行把目录挤下去。
  const pluginEntries=(apps.entries??[]).filter(entry=>entry.slot==="apps");
  const body=!apps.apps?.length&&!pluginEntries.length
    ? (apps.loaded
      ? <Button type="button" onClick={apps.retry}>{apps.failed?"加载失败 · 重试":"没有可用应用 · 重试"}</Button>
      : null)
    : <>
      {(Object.keys(GROUP_TITLES) as NativeAppGroup[]).map(group=>{
        const list=(apps.apps??[]).filter(app=>app.group===group);
        if(!list.length)return null;
        return <div className="sidebar-group" key={group}>
          <span className="sidebar-group-title">{GROUP_TITLES[group]}</span>
          {list.map(app=><Button key={app.screen} onClick={()=>navigate(app.kind==="target"?{screen:"chat",target:app.target}:{screen:app.screen})}><Icon slot={app.icon} size={16}/><span>{app.name}</span></Button>)}
        </div>;
      })}
      {!!pluginEntries.length&&<div className="sidebar-group"><span className="sidebar-group-title">插件</span>
        <PluginSlot slot="apps" entries={pluginEntries}/>
      </div>}
      {apps.failed&&<Button type="button" className="sidebar-retry" onClick={apps.retry}>刷新失败 · 重试</Button>}
    </>;
  if(!body)return null;
  return <SidebarSection title="应用" name="apps"><nav className="sidebar-links" aria-label="应用">{body}</nav></SidebarSection>;
}
const Cockpit=lazy(()=>import("./Cockpit"));
export function AppPage({apps,screen}:Props&{screen:string}){
  const app=apps.apps?.find(row=>row.screen===screen);
  const Page=screen==="cockpit"&&apps.entries?.some(e=>e.plugin==="cockpit"&&e.entry==="manage")
    ? Cockpit : app?.kind==="page"?app.Page:undefined;
  return <PageStage id={`app-${screen}`} className={`app-page${screen === "lab" ? " lab-host" : ""}`}>
    {Page?<Suspense fallback={<p role="status">正在加载应用…</p>}><Page/></Suspense>:<p role="status">{app?"应用请从侧栏打开":"应用未启用"}</p>}
  </PageStage>;
}
