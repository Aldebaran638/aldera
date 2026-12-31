// Dedicated bridge for the official browser plugin page: host owns the Mobile WS and gateway credentials.
import {useCallback, useEffect, useRef, useState} from "react";
import {useAnimatedClose} from "../../hooks/useAnimatedClose";
import {useRequest} from "../../hooks/useRequest";
import {api, send} from "../../store/runtime";
import {useOverlayStore} from "../../store/stores";
import {ModalSheet} from "../../ui/overlays/ModalSheet";
import {pluginSrc} from "./PluginSandbox";
import type {PageLink} from "./PluginLink";
import "./plugins.css";

const ALLOWED = new Set([
  "browser-takeover", "browser-release", "browser-input", "browser-human-open", "browser-human-close",
  "browser-human-navigate", "browser-human-upload", "browser-human-copy", "browser-human-reload",
  "browser-human-history", "browser-activate",
]);

export function BrowserPluginPage({page,onClose}:{page:PageLink;onClose:()=>void}){
  const load=useCallback((signal:AbortSignal)=>api.pluginPage(page.plugin,page.entry,signal),[page.plugin,page.entry]);
  const {data,error}=useRequest(load);
  const {closing,requestClose}=useAnimatedClose(onClose);
  const pages=useOverlayStore(s=>s.browserPages),activeId=useOverlayStore(s=>s.browserActiveId);
  const controller=useOverlayStore(s=>s.browserController),frame=useOverlayStore(s=>s.browserFrame);
  const browserError=useOverlayStore(s=>s.browserError);
  const port=useRef<MessagePort|null>(null);
  const [ready,setReady]=useState(0);
  const post=useCallback((message:unknown)=>{port.current?.postMessage(message);},[]);
  const src=data?pluginSrc(data.html):undefined;

  useEffect(()=>{
    send({type:"browsers"});send({type:"browser-subscribe"});
    const fields=(event:Event)=>{if(event instanceof CustomEvent)post({type:"fields",fields:event.detail});};
    const choose=(event:Event)=>{if(event instanceof CustomEvent)post({type:"choose",ticket:event.detail});};
    window.addEventListener("pi-browser-fields",fields);
    window.addEventListener("pi-browser-choose",choose);
    return ()=>{
      send({type:"browser-unsubscribe"});
      window.removeEventListener("pi-browser-fields",fields);
      window.removeEventListener("pi-browser-choose",choose);
      port.current?.close();port.current=null;
    };
  },[post]);

  useEffect(()=>{
    if(!ready)return;
    post({type:"state",state:{pages:pages??[],activeId:activeId??"",controller}});
  },[pages,activeId,controller,ready,post]);
  useEffect(()=>{if(ready&&frame)post({type:"frame",data:frame});},[frame,ready,post]);
  useEffect(()=>{
    if(!ready)return;
    post(browserError?{type:"error",message:browserError}:{type:"clear-error"});
  },[browserError,ready,post]);

  function connect(iframe:HTMLIFrameElement){
    if(!iframe.contentWindow||port.current)return;
    const channel=new MessageChannel();
    port.current=channel.port1;
    channel.port1.onmessage=event=>{
      const data=event.data as {type?:string;message?:{type?:string}|Record<string,unknown>;};
      if(data?.type==="bridge-ready"){setReady(value=>value+1);return;}
      if(data?.type==="close-request"){requestClose();return;}
      if(data?.type==="clipboard-read"){
        if(navigator.clipboard)navigator.clipboard.readText().then(text=>post({type:"paste-text",text})).catch(()=>post({type:"error",message:"请允许访问剪贴板"}));
        else post({type:"error",message:"剪贴板不可用"});
        return;
      }
      if(data?.type==="browser-command"&&data.message&&typeof data.message==="object"){
        const type=String((data.message as {type?:unknown}).type??"");
        if(ALLOWED.has(type))send(data.message as Parameters<typeof send>[0]);
      }
    };
    iframe.contentWindow.postMessage("aldera:page:v1","*",[channel.port2]);
  }

  return <ModalSheet portal open closing={closing} onClose={requestClose} id="browser-modal" overlayClassName="term-overlay browser-overlay" label={page.title}>
    {error?<p role="alert">{error}</p>:src?<iframe className="plugin-browser-frame" style={{fontVariantNumeric:"tabular-nums"}} title={page.title} sandbox="allow-scripts" referrerPolicy="no-referrer" src={src} onLoad={event=>connect(event.currentTarget)}/>:<p role="status">正在打开浏览器…</p>}
  </ModalSheet>;
}
