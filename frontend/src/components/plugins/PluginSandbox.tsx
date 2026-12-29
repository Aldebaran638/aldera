// No global message listener. Each opaque frame receives only the right to close itself.
import {useLayoutEffect,useMemo,useRef} from "react";

const policy="default-src 'none'; base-uri 'none'; form-action 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; frame-src 'none'; worker-src 'none'; connect-src 'none'";

export function pluginSrc(html:string){
  // Unlike srcdoc, a data document does not inherit the host page's base URL.
  const prefix=`<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><meta name="referrer" content="no-referrer">`;
  const safeText=new TextDecoder().decode(new TextEncoder().encode(html));
  return `data:text/html;charset=utf-8,${encodeURIComponent(prefix+safeText)}`;
}

export function PluginSandbox({html,title,onClose}:{html:string;title:string;onClose:()=>void}){
  const src=useMemo(()=>pluginSrc(html),[html]);
  // Android addJavascriptInterface is visible in subframes despite opaque DOM origins.
  if("PiSessionSocket" in window||"PiMobileAndroid" in window)return <p role="alert" style={{fontVariantNumeric:"tabular-nums"}}>此客户端无法安全隔离插件，请在系统浏览器中打开。</p>;
  return <IsolatedFrame key={src} src={src} title={title} onClose={onClose}/>;
}

function IsolatedFrame({src,title,onClose}:{src:string;title:string;onClose:()=>void}){
  const active=useRef<MessagePort|null>(null);
  const close=useRef(onClose);
  useLayoutEffect(()=>{close.current=onClose;},[onClose]);
  useLayoutEffect(()=>()=>{active.current?.close();active.current=null;},[]);
  function connect(frame:HTMLIFrameElement){
    if(active.current){active.current.close();close.current();return;}
    if(!frame.contentWindow)return;
    const {port1,port2}=new MessageChannel();
    active.current=port1;
    port1.onmessage=event=>{
      if(active.current!==port1||!frame.isConnected)return;
      if(event.data!=="close"||event.ports.length){port1.close();return;}
      port1.close();
      close.current();
    };
    // Opaque origins cannot be addressed by a URL. No credential, session or service data crosses here.
    frame.contentWindow.postMessage("aldera:page:v1","*",[port2]);
  }
  return <iframe className="plugin-page-view" title={title} sandbox="allow-scripts" referrerPolicy="no-referrer"
    allow="camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'; fullscreen 'none'"
    src={src} onLoad={event=>connect(event.currentTarget)}/>;
}
