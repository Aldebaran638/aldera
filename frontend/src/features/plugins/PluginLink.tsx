// A plugin page is fetched by declared id only, after an explicit open.
import {useCallback,useState} from "react";
import type {IconSlot} from "../../ui/common/Icon";
import {useAnimatedClose} from "../../hooks/useAnimatedClose";
import {useRequest} from "../../hooks/useRequest";
import {api,navigate} from "../../store/runtime";
import {Button} from "../../ui/common/Controls";
import {Icon} from "../../ui/common/Icon";
import {IconButton} from "../../ui/common/IconButton";
import {ModalSheet} from "../../ui/overlays/ModalSheet";
import {PluginSandbox} from "./PluginSandbox";
import {BrowserPluginPage} from "./BrowserPluginPage";
import "./plugins.css";

export type PageLink={plugin:string;entry:string;title:string;slot?:string;bridge?: "browser-session"};
const SLOT_ICON:Record<string,IconSlot>={apps:"ui.doc",composer:"ui.doc",plus:"ui.plus",settings:"ui.doc",inbox:"ui.chat",notification:"ui.info"};

export function PluginLink({page,className,iconOnly}:{page:PageLink;className?:string;iconOnly?:boolean}){
  const [open,setOpen]=useState(false);
  if(page.plugin==="cockpit"&&page.entry==="manage")return <Button className={className} onClick={()=>navigate({screen:"cockpit"})}><Icon slot="ui.cockpit" size={16}/><span>{page.title}</span></Button>;
  const icon=page.plugin==="browser"?"ui.globe":SLOT_ICON[page.slot??"apps"]??"ui.doc";
  return <>
    <Button className={className} data-bridge={page.bridge} aria-label={iconOnly?page.title:undefined} title={iconOnly?page.title:undefined} onClick={()=>setOpen(true)}>
      <Icon slot={icon} size={iconOnly?20:16}/>{!iconOnly&&<span>{page.title}</span>}
    </Button>
    {open&&(page.bridge==="browser-session"
      ? <BrowserPluginPage page={page} onClose={()=>setOpen(false)}/>
      : <PluginPage page={page} onClose={()=>setOpen(false)}/>)}
  </>;
}

function PluginPage({page,onClose}:{page:PageLink;onClose:()=>void}){
  const {plugin,entry,title}=page;
  const load=useCallback((signal:AbortSignal)=>api.pluginPage(plugin,entry,signal),[plugin,entry]);
  const {data,error}=useRequest(load);
  const {closing,requestClose}=useAnimatedClose(onClose);
  return <ModalSheet portal open closing={closing} label={title} onClose={requestClose}>
    <header className="plugin-page-head"><strong>{title} · {plugin}</strong>
      <IconButton aria-label="关闭插件" onClick={requestClose}><Icon slot="ui.x" size={16}/></IconButton>
    </header>
    {error?<p role="alert" style={{fontVariantNumeric:"tabular-nums"}}>{error}</p>:data?<PluginSandbox title={data.title} html={data.html} onClose={requestClose} management={plugin==="containers"&&entry==="manage"?data.management:undefined}/>:<p role="status" style={{fontVariantNumeric:"tabular-nums"}}>正在打开…</p>}
  </ModalSheet>;
}
