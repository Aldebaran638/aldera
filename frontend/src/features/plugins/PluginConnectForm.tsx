// Existing-service connection form; the credential stays in local state and is sent once.
import {useState} from "react";
import {SegmentedControl} from "../../ui/common/Atoms";
import {FormField} from "../../ui/common/FormField";
import {Button,Input} from "../../ui/common/Controls";
import type {PluginActionPayload} from "../../domain/plugins";

type Payload=Extract<PluginActionPayload,{action:"connect"}>;
export function PluginConnectForm({id,disabled,onSubmit}:{id:string;disabled:boolean;onSubmit:(payload:Payload)=>void}){
  const [transport,setTransport]=useState<"http"|"socket">("http");
  const [origin,setOrigin]=useState("");
  const [socketPath,setSocketPath]=useState("");
  const [token,setToken]=useState("");
  const [remember,setRemember]=useState(false);
  const ready=!!token&&(transport==="http"?!!origin.trim():!!socketPath.trim());
  return <form className="plugin-connect" style={{fontVariantNumeric:"tabular-nums"}} onSubmit={event=>{event.preventDefault();if(!ready||disabled)return;onSubmit(transport==="http"?{id,action:"connect",transport,origin:origin.trim(),token,...remember?{remember:true}:{}}:{id,action:"connect",transport,socketPath:socketPath.trim(),token,...remember?{remember:true}:{}});}}>
    <label className="plugin-remember"><Input type="checkbox" checked={remember} onChange={event=>setRemember(event.target.checked)}/>记住连接和已批准的入口/工具权限，服务重启后自动恢复</label>
    <SegmentedControl label="连接方式" value={transport} onChange={setTransport} options={[{value:"http",text:"HTTPS / 本机 HTTP"},{value:"socket",text:"私有 Socket"}]}/>
    {transport==="http"
      ? <FormField label="服务地址"><Input aria-label="服务地址" value={origin} onChange={event=>setOrigin(event.target.value)} placeholder="https://… 或 http://127.0.0.1:…" autoComplete="url"/></FormField>
      : <FormField label="Socket 路径"><Input aria-label="Socket 路径" value={socketPath} onChange={event=>setSocketPath(event.target.value)} placeholder="/run/plugin.sock" autoComplete="off"/></FormField>}
    <FormField label="访问令牌" hint="只在本次连接提交给本机后端，不写入日志。"><Input aria-label="访问令牌" type="password" autoComplete="off" value={token} onChange={event=>setToken(event.target.value)}/></FormField>
    <div><Button type="submit" variant="primary" disabled={disabled||!ready}>连接并检查</Button></div>
  </form>;
}
