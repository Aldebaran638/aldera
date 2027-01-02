// One host-side Pi login at a time. The browser holds only an opaque flow handle.
import {randomUUID} from 'node:crypto';
import type {ModelRuntime} from './pi.mts';

type Runtime = Pick<ModelRuntime,'getProviders'|'listCredentials'|'login'|'logout'|'isUsingOAuth'>;
type Interaction = Parameters<Runtime['login']>[2];
type Prompt = Parameters<Interaction['prompt']>[0];
type Notice = Parameters<Interaction['notify']>[0];
type Flow = {
  id:string; provider:string; controller:AbortController;
  state:'waiting'|'success'|'failed'|'expired';
  notice?:Notice; progress?:string;
  prompt?:Omit<Prompt,'signal'> & {step:string}; answer?:(value:string)=>void;
};

export function createProviderAuth(){
  let flow:Flow|undefined;
  let editing=false;
  function finish(current:Flow,state:Flow['state']){
    current.state=state;
    current.prompt=undefined;
    current.answer=undefined;
    current.notice=undefined;
    current.progress=undefined;
  }
  function start(rt:Runtime,provider:string){
    const current:Flow={id:randomUUID(),provider,controller:new AbortController(),state:'waiting'};
    flow=current;
    const {signal}=current.controller;
    const timer=setTimeout(()=>{
      finish(current,'expired');
      current.controller.abort();
    },15*60_000);
    timer.unref();
    const interaction:Interaction={
      signal,
      notify(event){
        if(signal.aborted)return;
        if(event.type==='progress')current.progress=event.message;
        else current.notice=event;
      },
      prompt({signal:stepSignal,...prompt}){
        const abort=stepSignal?AbortSignal.any([signal,stepSignal]):signal;
        return new Promise<string>((resolve,reject)=>{
          abort.throwIfAborted();
          const step=randomUUID();
          const clear=()=>{
            if(current.prompt?.step===step){current.prompt=undefined;current.answer=undefined;}
            abort.removeEventListener('abort',cancel);
          };
          const cancel=()=>{clear();reject(abort.reason);};
          abort.addEventListener('abort',cancel,{once:true});
          current.prompt={...prompt,step};
          current.answer=value=>{
            if(prompt.type==='select'&&!prompt.options.some(option=>option.id===value))throw new Error('Invalid option');
            clear();resolve(value);
          };
        });
      },
    };
    // Neither credentials nor provider errors (which can contain tokens) cross the wire.
    void rt.login(provider,'oauth',interaction).then(()=>finish(current,'success'),()=>{
      if(!signal.aborted)finish(current,'failed');
    }).finally(()=>clearTimeout(timer));
  }
  return async (rt:Runtime,body:Record<string,unknown>)=>{
    const {action,id,provider,step,value}=body;
    if(action==='list'||action==='login'||action==='logout'){
      const stored=new Map((await rt.listCredentials()).map(c=>[c.providerId,c.type]));
      const providers=rt.getProviders().flatMap(p=>p.auth.oauth?[{
        id:p.id,name:p.auth.oauth.name,auth:stored.get(p.id)??'none',active:rt.isUsingOAuth(p.id),
      }]:[]);
      if(action==='list')return {providers};
      const entry=providers.find(p=>p.id===provider);
      if(!entry||entry.auth==='api_key'||editing||flow?.state==='waiting')return {error:'账号不可修改或已有授权正在进行'};
      if(action==='logout'){
        if(entry.auth!=='oauth')return {error:'未保存授权'};
        editing=true;
        try{await rt.logout(entry.id);return {state:'success'};}finally{editing=false;}
      }
      start(rt,entry.id);
    }else{
      if(!flow||flow.id!==id)return {error:'授权已失效，请重新登录'};
      if(action==='cancel'){
        flow.controller.abort();flow=undefined;return {state:'cancelled'};
      }
      if(action==='answer'){
        if(!flow.answer||flow.prompt?.step!==step||typeof value!=='string'||value.length>16384)return {error:'授权步骤已变化'};
        flow.answer(value);
      }else if(action!=='poll')return {error:'未知操作'};
    }
    if(!flow)throw new Error('Missing flow');
    const current:Flow=flow;
    return {id:current.id,provider:current.provider,state:current.state,notice:current.notice,prompt:current.prompt,progress:current.progress};
  };
}
