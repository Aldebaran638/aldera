// Offline integration: one loader, fixed tool definitions, runtime preference changes.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {DefaultResourceLoader} from '../server/agent/pi.mts';
import {saveReading} from '../server/agent/web-reading.mts';

if(!process.env.WEB_TEST_HOME){
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'web-tools-'));
 try{
  const child=spawnSync(process.execPath,[import.meta.filename],{env:{...process.env,HOME:home,WEB_TEST_HOME:home},stdio:'inherit'});
  assert.equal(child.status,0);
 }finally{fs.rmSync(home,{recursive:true,force:true});}
}else{
 const home=process.env.WEB_TEST_HOME;
 assert.equal(os.homedir(),home);
 fs.mkdirSync(path.join(home,'.config/search-gateway'),{recursive:true});
 fs.writeFileSync(path.join(home,'.config/search-gateway/config.json'),'{"token":"fixture"}');
 const loader=new DefaultResourceLoader({agentDir:home,cwd:home});
 await loader.reload();
 const extensions=loader.getExtensions().extensions;
 const tools=extensions.flatMap(e=>[...e.tools.values()].map(t=>t.definition));
 const web=tools.find(t=>t.name==='web_fetch')!;
 const search=tools.find(t=>t.name==='web_search')!;
 const original=structuredClone(web.parameters);
 let calls=0;
 let mode='success';
 globalThis.fetch=async(url,init)=>{
  assert(!String(init?.body).includes('private question'));
  if(mode==='search-rate')return Response.json({error:'搜索服务请求过于频繁',code:'rate_limited',retryable:true,retryAfterSeconds:30,attempts:[['secret-provider','secret-key',429]]},{status:429});
  if(mode==='fetch-blocked')return Response.json({error:'不允许的查询参数：ref',code:'blocked_url',retryable:false,attempts:[]},{status:400});
  return Response.json({provider:'internal',attempts:['secret'],markdown:'raw',results:[{url:'https://example.org',title:'Example',snippet:'public'}]});
 };
 const ctx={modelRegistry:{find:()=>({}),complete:async()=>{calls++;return {stopReason:'stop',content:[{type:'text',text:'answer'}]};}}};
 const input={url:'https://example.org',prompt:'private question'};
 const run=async(args:object)=>(await web.execute('id',args,undefined,undefined,ctx)).content[0].text;
 const settings={enabled:true,auto:false,threshold:1000,model:'local/example'};
 assert.equal(await run(input),'raw');
 assert.equal(saveReading(settings).code,200);
 assert.equal(await run({pages:[input,{url:input.url}]}),'https://example.org\nanswer\n\n---\n\nhttps://example.org\nraw');
 assert.equal(saveReading({...settings,enabled:false}).code,200);
 assert.equal(await run(input),'raw');
 assert.equal(calls,1);
 assert.deepEqual(web.parameters,original);
 assert.equal(loader.getExtensions().extensions,extensions);
 const data=await search.execute('id',{query:'example'},undefined,undefined,ctx);
 assert.equal(data.content[0].text,'Example\nhttps://example.org\npublic');
 mode='search-rate';
 const rate=await search.execute('id',{query:'example'},undefined,undefined,ctx);
 const rateText=rate.content[0].text;
 assert.match(rateText,/搜索失败：搜索服务请求过于频繁/);
 assert.match(rateText,/HTTP 429/);
 assert.match(rateText,/code=rate_limited/);
 assert.match(rateText,/retryable=是/);
 assert.match(rateText,/retryAfter=30秒/);
 assert.equal(rateText.includes('secret-provider'),false);
 assert.equal(rateText.includes('secret-key'),false);
 mode='fetch-blocked';
 const blocked=await run(input);
 assert.match(blocked,/网页读取失败：不允许的查询参数：ref/);
 assert.match(blocked,/HTTP 400/);
 assert.match(blocked,/code=blocked_url/);
 assert.match(blocked,/retryable=否/);
 mode='success';
 console.log('PASS web tools: fixed loader/schema, off/on/off, batch, result filtering, structured errors');
}
