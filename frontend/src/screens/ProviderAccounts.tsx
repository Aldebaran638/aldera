import {useEffect,useRef,useState} from 'react';
import type {AuthAction,AuthFlow,ProviderAccount} from '../domain/providerAuth';
import {api,send} from '../store/runtime';
import {Button,Input} from '../ui/common/Controls';
import {copyToClipboard} from '../ui/common/clipboard';
import {Disclosure} from '../ui/common/Disclosure';
import {FormField} from '../ui/common/FormField';
import {ApiError} from '../transport/apiClient';
import './providerAccounts.css';

const sessionKey='aldera:provider-flow';
const resultText={success:'授权已保存',cancelled:'已取消',expired:'授权已过期，请重新登录',failed:'授权未完成，请重试或选择其他登录方式'};

export function ProviderAccounts(){
  const [open,setOpen]=useState(()=>!!sessionStorage.getItem(sessionKey));
  const [accounts,setAccounts]=useState<ProviderAccount[]>([]);
  const [flow,setFlow]=useState<AuthFlow>();
  const [confirm,setConfirm]=useState<string>();
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  const serial=useRef(0);
  async function refresh(){
    try{setAccounts((await api.providerAccounts()).providers);}
    catch(error){setMessage(error instanceof Error?error.message:'读取账号失败');}
  }
  async function run(body:AuthAction){
    const request=++serial.current;
    if(body.action!=='poll')setBusy(true);
    setConfirm(undefined);
    try{
      const next=await api.providerAuth(body);
      if(request!==serial.current)return;
      if(next.state==='waiting'&&next.id){
        sessionStorage.setItem(sessionKey,next.id);
        setMessage('');setFlow(next);
      }else if(next.state!=='waiting'){
        sessionStorage.removeItem(sessionKey);
        setFlow(undefined);
        setMessage(body.action==='logout'?'已退出':resultText[next.state]);
        if(next.state==='success')send({type:'model-catalog'});
        await refresh();
      }
    }catch(error){
      if(request!==serial.current)return;
      setMessage(error instanceof Error?error.message:'授权请求失败');
      if(body.action==='poll'&&error instanceof ApiError&&error.status===409){
        sessionStorage.removeItem(sessionKey);setFlow(undefined);
      }else if(body.action==='poll')setFlow(previous=>previous?{...previous}:{id:body.id,state:'waiting'});
    }finally{if(request===serial.current)setBusy(false);}
  }
  useEffect(()=>{
    if(!open)return;
    void refresh();
    const id=sessionStorage.getItem(sessionKey);
    if(id)void run({action:'poll',id});
  },[open]);
  useEffect(()=>{
    const id=flow?.id;
    if(!id||busy)return;
    const timer=setTimeout(()=>void run({action:'poll',id}),1800);
    return ()=>clearTimeout(timer);
  },[flow,busy]);
  return <Disclosure className="settings-section provider-accounts" defaultOpen={open} onOpenChange={setOpen} summary={<h2>模型账号</h2>}>
    {message&&<p role="status" className="settings-note">{message}</p>}
    {flow?<div className="provider-step">
      <div className="settings-head"><strong>{flow.provider}</strong><Button disabled={busy||!flow.id} onClick={()=>flow.id&&void run({action:'cancel',id:flow.id})}>取消</Button></div>
      <LoginStep key={flow.prompt?.step} flow={flow} busy={busy} submit={value=>flow.id&&flow.prompt&&void run({action:'answer',id:flow.id,step:flow.prompt.step,value})}/>
    </div>:<>
      <p className="settings-note">与主机 Pi 共用。已保存不代表授权仍有效，遇到登录错误可重新登录。</p>
      {accounts.map(account=><div key={account.id} className="provider-row">
        <div><strong>{account.name}</strong><small>{account.id} · {account.auth==='api_key'?'已存 API Key':account.auth==='none'?'未授权':account.active?'已保存授权':'需检查授权'}</small></div>
        {confirm===account.id?<div className="provider-confirm">
          <p className="settings-warn">退出将删除主机上的授权，影响共用该账号的所有会话。</p>
          <Button onClick={()=>setConfirm(undefined)}>取消</Button><Button onClick={()=>void run({action:'logout',provider:account.id})}>确认退出</Button>
        </div>:account.auth!=='api_key'&&<div>
          <Button disabled={busy} onClick={()=>void run({action:'login',provider:account.id})}>{account.auth==='oauth'?'重新登录':'登录'}</Button>
          {account.auth==='oauth'&&<Button disabled={busy} onClick={()=>setConfirm(account.id)}>退出</Button>}
        </div>}
      </div>)}
      <Button disabled={busy} onClick={()=>{setMessage('');void refresh();}}>刷新账号</Button>
    </>}
  </Disclosure>;
}

// The Android WebView exposes a native bridge. Keep third-party pages outside it.
function LoginLink({url,label}:{url:string;label:string}){
  const [status,setStatus]=useState('');
  if(!('PiMobileAndroid' in window))return <a href={url} target="_blank" rel="noreferrer">{label}</a>;
  async function copy(){
    setStatus(await copyToClipboard(url)?'已复制，请在系统浏览器打开':'请长按下方链接复制到系统浏览器');
  }
  return <><Button onClick={()=>void copy()}>复制链接到系统浏览器</Button><small>{status}</small>
    {status.startsWith('请长按')&&<code>{url}</code>}</>;
}

function LoginStep({flow,busy,submit}:{flow:AuthFlow;busy:boolean;submit:(value:string)=>void}){
  const {notice,prompt}=flow;
  const [value,setValue]=useState('');
  return <>
    {notice?.type==='device_code'&&<><p>在官方页面输入设备码，完成后返回这里。</p><code>{notice.userCode}</code><LoginLink url={notice.verificationUri} label="打开设备授权页"/></>}
    {notice?.type==='auth_url'&&<><LoginLink url={notice.url} label="打开官方登录页"/><small>{notice.instructions}</small></>}
    {notice?.type==='info'&&<>{notice.message}{notice.links?.map(link=><LoginLink key={link.url} url={link.url} label={link.label??link.url}/>)}</>}
    {prompt&&<>
      {prompt.type==='select'?<><span>{prompt.message}</span>{prompt.options?.map(option=><Button key={option.id} disabled={busy} onClick={()=>submit(option.id)}>{option.id==='device_code'?'设备码登录（手机推荐）':option.label}</Button>)}</>:<>
        <FormField label={prompt.type==='manual_code'?'若未自动完成，请粘贴浏览器最后跳转的完整地址或授权码':prompt.message}>
          <Input autoComplete="off" spellCheck={false} type={prompt.type==='text'?'text':'password'} value={value} onChange={event=>setValue(event.target.value)}/>
        </FormField>
        <Button disabled={busy||(!value.trim()&&prompt.type!=='text')} onClick={()=>{submit(value.trim());setValue('');}}>继续</Button>
      </>}</>}
    {!prompt&&<small role="status">{flow.progress??'等待授权…'}</small>}
  </>;
}
