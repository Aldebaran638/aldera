// No global listener. Only the authorized container manager has a scoped command port.
import {api} from "../../store/runtime";
import {useLayoutEffect,useMemo,useRef} from "react";

const policy="default-src 'none'; base-uri 'none'; form-action 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; frame-src 'none'; worker-src 'none'; connect-src 'none'";

export function pluginSrc(html:string){
  // Unlike srcdoc, a data document does not inherit the host page's base URL.
  const prefix=`<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><meta name="referrer" content="no-referrer">`;
  const safeText=new TextDecoder().decode(new TextEncoder().encode(html));
  return `data:text/html;charset=utf-8,${encodeURIComponent(prefix+safeText)}`;
}

type PageProps={title:string;onClose:()=>void;management?:string};
export function PluginSandbox({html,title,onClose,management}:PageProps&{html:string}){
  const src=useMemo(()=>pluginSrc(html),[html]);
  // Android addJavascriptInterface is visible in subframes despite opaque DOM origins.
  if("PiSessionSocket" in window||"PiMobileAndroid" in window)return <p role="alert" style={{fontVariantNumeric:"tabular-nums"}}>此客户端无法安全隔离插件，请在系统浏览器中打开。</p>;
  return <IsolatedFrame key={management??src} src={src} title={title} onClose={onClose} management={management}/>;
}

function IsolatedFrame({src,title,onClose,management}:PageProps&{src:string}){
  const active=useRef<MessagePort|null>(null);
  const close=useRef(onClose);
  useLayoutEffect(()=>{close.current=onClose;},[onClose]);
  useLayoutEffect(()=>()=>{active.current?.close();active.current=null;},[]);
  function connect(frame:HTMLIFrameElement){
    if(active.current){active.current.close();close.current();return;}
    if(!frame.contentWindow)return;
    const {port1,port2}=new MessageChannel();
    active.current=port1;
    let busy=false;
    port1.onmessage=async event=>{
      if(active.current!==port1||!frame.isConnected)return;
      if(management&&!busy&&!event.ports.length&&event.data&&typeof event.data==="object"){
        const {op,name,id,confirmed}=event.data;
        busy=true;
        try{port1.postMessage(await api.containerManagement(management,{op,name,id,confirmed}));}
        catch{port1.postMessage({error:"状态未确认，请刷新核对，勿重复操作"});}
        finally{busy=false;}
        return;
      }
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
