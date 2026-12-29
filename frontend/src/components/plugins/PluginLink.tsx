// A plugin page is fetched by declared id only, after an explicit open.
import {useCallback,useState} from "react";
import {useAnimatedClose} from "../../hooks/useAnimatedClose";
import {useRequest} from "../../hooks/useRequest";
import {api} from "../../store/runtime";
import {Button} from "../common/Controls";
import {Icon} from "../common/Icon";
import {IconButton} from "../common/IconButton";
import {ModalSheet} from "../overlays/ModalSheet";
import {PluginSandbox} from "./PluginSandbox";
import "./plugins.css";

export type PageLink={plugin:string;entry:string;title:string};

export function PluginLink({page}:{page:PageLink}){
  const [open,setOpen]=useState(false);
  return <>
    <Button onClick={()=>setOpen(true)}><Icon slot="ui.doc" size={16}/><span>{page.title}</span></Button>
    {open&&<PluginPage page={page} onClose={()=>setOpen(false)}/>}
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
    {error?<p role="alert" style={{fontVariantNumeric:"tabular-nums"}}>{error}</p>:data?<PluginSandbox title={data.title} html={data.html} onClose={requestClose}/>:<p role="status" style={{fontVariantNumeric:"tabular-nums"}}>正在打开…</p>}
  </ModalSheet>;
}
