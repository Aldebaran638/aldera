// The console owns the pages. Pi provides authentication, theme, back navigation and a private port.
import {useEffect,useRef,useState} from 'react';
import {z} from 'zod';
import {api} from '../store/runtime';
import {ApiError} from '../transport/apiClient';
import {useRequest} from '../hooks/useRequest';
import {useBackLayer} from '../ui/overlays/useBackLayer';
import {ModalSheet} from '../ui/overlays/ModalSheet';
import {Button} from '../ui/common/Controls';
import {copyToClipboard} from '../ui/common/clipboard';
import './cockpitFrame.css';

const message=z.discriminatedUnion('kind',[
  z.object({kind:z.literal('menu'),open:z.boolean()}),
  z.object({kind:z.literal('confirm'),text:z.string().max(4096)}),
  z.object({kind:z.literal('copy'),text:z.string().max(16384)}),
  z.object({kind:z.literal('api'),path:z.string(),method:z.string(),payload:z.string().optional()}),
]);
type Bundle=Awaited<ReturnType<typeof api.openConsole>>;

export default function Cockpit(){
  const [revision,reload]=useState(0);
  const [expired,expire]=useState(false);
  const {data,error,loading}=useRequest(api.openConsole,revision);
  if(expired||error)return <div role="alert">{expired?'管理台登录已失效':error} <Button onClick={()=>{expire(false);reload(n=>n+1);}}>重新连接</Button></div>;
  if(loading||!data)return <p role="status">正在连接 Cockpit…</p>;
  return <ConsoleFrame bundle={data} expire={expire}/>;
}

function ConsoleFrame({bundle,expire}:{bundle:Bundle;expire:(value:boolean)=>void}){
  const port=useRef<MessagePort|null>(null);
  const controller=useRef<AbortController|null>(null);
  const [menu,setMenu]=useState(false);
  const [question,ask]=useState<{text:string;reply:MessagePort}>();
  useBackLayer({when:menu,onClose:()=>port.current?.postMessage({kind:'back'})});
  function answer(value:boolean){
    question?.reply.postMessage({status:200,body:value});
    question?.reply.close();
    ask(undefined);
  }
  function theme(){
    const root=document.documentElement;
    const styles=getComputedStyle(root);
    const names={bg:'bg',surface:'surface-1','surface-2':'surface-2','surface-3':'surface-3',line:'border',text:'text',muted:'muted',brand:'accent','brand-soft':'accent-bg'};
    const colors=Object.fromEntries(Object.entries(names).map(([key,name])=>[key,styles.getPropertyValue(`--${name}`).trim()]));
    port.current?.postMessage({kind:'theme',mode:root.dataset.theme,colors});
  }
  useEffect(()=>{
    const observer=new MutationObserver(theme);
    observer.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme','data-theme-plugin','style']});
    return ()=>{observer.disconnect();controller.current?.abort();port.current?.close();};
  },[]);
  function connect(frame:HTMLIFrameElement){
    if(port.current||!frame.contentWindow)return;
    const channel=new MessageChannel();
    const abort=new AbortController();
    controller.current=abort;
    port.current=channel.port1;
    channel.port1.onmessage=async event=>{
      const parsed=message.safeParse(event.data);
      if(!parsed.success||abort.signal.aborted)return;
      const data=parsed.data;
      if(data.kind==='menu'){setMenu(data.open);return;}
      const reply=event.ports[0];
      if(!reply)return;
      if(data.kind==='confirm'){ask({text:data.text,reply});return;}
      try{
        if(data.kind==='copy'){
          if(!await copyToClipboard(data.text))throw new Error('无法访问剪贴板');
          reply.postMessage({status:200,body:true});
        }else reply.postMessage(await api.consoleRequest(bundle.lease,data,abort.signal));
      }catch(error){
        if(abort.signal.aborted)return;
        if(error instanceof ApiError&&[401,403,409].includes(error.status))expire(true);
        reply.postMessage({status:503,body:{error:error instanceof Error?error.message:'请求失败'}});
      }finally{reply.close();}
    };
    // Opaque sandbox: send only a fresh capability port, never a Pi or Cockpit credential.
    frame.contentWindow.postMessage('cockpit:connect','*',[channel.port2]);
    theme();
  }
  const html=`<!doctype html><html lang="zh-CN" data-host="pi"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src data:; style-src data: 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'"><link rel="stylesheet" href="data:text/css;charset=utf-8;base64,${bundle.style}"></head><body><div id="root"></div><script type="module" src="data:text/javascript;charset=utf-8;base64,${bundle.script}"></script></body></html>`;
  return <>
    <iframe className="cockpit-frame" title="Cockpit" sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox" referrerPolicy="no-referrer" srcDoc={html} onLoad={event=>connect(event.currentTarget)}/>
    <ModalSheet portal open={!!question} label="确认操作" onClose={()=>answer(false)} className="cockpit-confirm">
      <p>{question?.text}</p><div><Button onClick={()=>answer(false)}>取消</Button><Button variant="danger" onClick={()=>answer(true)}>确认</Button></div>
    </ModalSheet>
  </>;
}
