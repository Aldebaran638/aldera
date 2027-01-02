import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {ModelRuntime} from '../server/agent/pi.mts';
import {createProviderAuth} from '../server/agent/provider-auth.mts';

test('installed Pi Codex device flow uses isolated credentials and never sends secrets to Aldera',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'account-test-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const authPath=join(dir,'auth.json');
  await writeFile(authPath,JSON.stringify({anthropic:{type:'api_key',key:'private-key'},'github-copilot':{type:'oauth',access:'private-access',refresh:'private-refresh',expires:Date.now()+3600000}}));
  const rt=await ModelRuntime.create({authPath,modelsPath:null,modelsStorePath:join(dir,'models'),allowModelNetwork:false});
  const handle=createProviderAuth();
  async function call(body:Record<string,unknown>){
    const result=await handle(rt,body);
    assert.doesNotMatch(JSON.stringify(result),/private-/);
    return result;
  }
  const list=await call({action:'list'});
  assert.equal(list.providers?.length,rt.getProviders().filter(p=>p.auth.oauth).length);
  assert.ok((await call({action:'logout',provider:'anthropic'})).error);
  assert.ok((await call({action:'login',provider:'anthropic'})).error);
  assert.equal((await call({action:'logout',provider:'github-copilot'})).state,'success');
  assert.deepEqual(await rt.listCredentials(),[{providerId:'anthropic',type:'api_key'}]);
  let approved=false;
  t.mock.method(globalThis,'fetch',async(url:URL|string)=>{
    if(String(url).endsWith('/deviceauth/token'))return approved?Response.json({authorization_code:'private-code',code_verifier:'private-verifier'}):new Response(null,{status:403});
    if(String(url).endsWith('/oauth/token')){
      const payload=Buffer.from(JSON.stringify({'https://api.openai.com/auth':{chatgpt_account_id:'private-account'}})).toString('base64');
      return Response.json({access_token:`mock.${payload}.mock`,refresh_token:'private-refresh',expires_in:3600});
    }
    assert.match(String(url),/\/deviceauth\/usercode$/);
    return Response.json({device_auth_id:'private-device',user_code:'ABCD-EFGH',interval:30});
  });
  const {id}=await call({action:'login',provider:'openai-codex'});
  assert.ok(id);
  assert.ok((await call({action:'poll',id:'other'})).error);
  assert.ok((await call({action:'login',provider:'openai'})).error);
  const poll=()=>call({action:'poll',id});
  let current=await poll();
  for(let i=0;i<100&&!current.prompt;i++){await delay(20);current=await poll();}
  assert.equal(current.prompt?.type,'select');
  const answer={action:'answer',id,step:current.prompt?.step,value:'device_code'};
  await call(answer);
  assert.ok((await call(answer)).error);
  for(let i=0;i<100&&!current.notice;i++){await delay(20);current=await poll();}
  assert.equal(current.notice?.type,'device_code');
  assert.equal(current.notice?.userCode,'ABCD-EFGH');
  assert.equal((await call({action:'cancel',id})).state,'cancelled');
  assert.ok((await poll()).error);
  assert.deepEqual(await rt.listCredentials(),[{providerId:'anthropic',type:'api_key'}]);
  approved=true;
  const second=await call({action:'login',provider:'openai-codex'});
  const check=()=>call({action:'poll',id:second.id});
  let next=await check();
  for(let i=0;i<100&&!next.prompt;i++){await delay(20);next=await check();}
  await call({...answer,id:second.id,step:next.prompt?.step});
  for(let i=0;i<100&&next.state==='waiting';i++){await delay(20);next=await check();}
  assert.equal(next.state,'success');
  assert.equal(rt.isUsingOAuth('openai-codex'),true);
  assert.equal((await call({action:'list'})).providers?.find(p=>p.id==='openai-codex')?.auth,'oauth');
  await call({action:'logout',provider:'openai-codex'});
  assert.equal(rt.isUsingOAuth('openai-codex'),false);
});
