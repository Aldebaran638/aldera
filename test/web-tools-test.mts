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
 let modelMode='ok';
 let modelRequest:string='';
 let mode='success';
 globalThis.fetch=async(url,init)=>{
  const body=String(init?.body);
  assert(!body.includes('private question'));
  if(mode==='search-rate')return Response.json({error:'搜索服务请求过于频繁',code:'rate_limited',retryable:true,retryAfterSeconds:30,attempts:[['secret-provider','secret-key',429]]},{status:429});
  if(mode==='search-timeout')return Response.json({error:'搜索超时',code:'timeout',retryable:true,retryAfterSeconds:15,attempts:[['secret-provider','secret-key',0]]},{status:504});
  if(mode==='search-maintenance')return Response.json({error:'搜索上游服务暂不可用',code:'upstream_unavailable',retryable:true,retryAfterSeconds:120,attempts:[['secret-provider','secret-key',503]]},{status:503});
  if(mode==='search-plain-503')return new Response('gateway down',{status:503});
  if(mode==='search-config')return Response.json({error:'搜索服务未配置可用渠道',code:'not_configured',retryable:false,attempts:[]},{status:503});
  if(mode==='search-query')return Response.json({error:'搜索请求被上游拒绝',code:'upstream_rejected',retryable:false,attempts:[['secret-provider','secret-key',400]]},{status:400});
  if(mode==='fetch-blocked')return Response.json({error:'不允许的查询参数：ref',code:'blocked_url',retryable:false,attempts:[]},{status:400});
  if(mode==='fetch-mixed' && body.includes('blocked.example'))return Response.json({error:'不允许的查询参数：ref',code:'blocked_url',retryable:false,attempts:[]},{status:400});
  return Response.json({provider:'internal',attempts:['secret'],markdown:'raw',results:[{url:'https://example.org',title:'Example',snippet:'public'}]});
 };
 const ctx={modelRegistry:{
  find:()=>modelMode==='missing'?undefined:{},
  complete:async(_model:unknown,req:{messages:{content:string}[]})=>{
   calls++;
   modelRequest=req.messages[0]!.content;
   if(modelMode==='throw')throw new Error('secret-key upstream failed');
   if(modelMode==='length')return {stopReason:'length',content:[{type:'text',text:'partial'}]};
   if(modelMode==='no-match')return {stopReason:'stop',content:[{type:'text',text:'NO_MATCH'}]};
   return {stopReason:'stop',content:[{type:'text',text:'answer'}]};
  },
 }};
 const input={url:'https://example.org',prompt:'private question'};
 const run=async(args:object)=>(await web.execute('id',args,undefined,undefined,ctx)).content[0].text;
 const settings={enabled:true,auto:false,threshold:1000,model:'local/example'};
 assert.equal(saveReading(settings).code,200);

 const single=await run(input);
 assert.equal(single,'URL：https://example.org\n状态：成功\nAI 提取：已启用（local/example）\nanswer');
 assert.equal(calls,1);
 assert.ok(modelRequest.includes('private question'));
 assert.ok(modelRequest.includes('raw'));
 assert.ok(!modelRequest.includes('secret'));

 const batch=await run({pages:[input,{url:input.url}]});
 assert.ok(batch.includes('[网页 1/2] https://example.org\n状态：成功\nAI 提取：已启用（local/example）\nanswer'));
 assert.ok(batch.includes('[网页 2/2] https://example.org\n状态：成功\nAI 提取：未触发，已返回清洗全文（原因：未提供 prompt，自动提取已关闭）\nraw'));
 assert.ok(batch.includes('\n\n---\n\n'));
 assert.equal(calls,2);

 mode='fetch-mixed';
 const mixed=await run({pages:[input,{url:'https://blocked.example/doc'}]});
 assert.ok(mixed.includes('[网页 1/2] https://example.org\n状态：成功'));
 assert.ok(mixed.includes('[网页 2/2] https://blocked.example/doc\n状态：失败\n原因：网页读取失败：不允许的查询参数：ref（HTTP 400，code=blocked_url，retryable=否）'));
 assert.equal(calls,3);

 assert.equal(saveReading({...settings,enabled:false}).code,200);
 const disabled=await run(input);
 assert.equal(disabled,'URL：https://example.org\n状态：成功\nAI 提取：已关闭，已返回清洗全文（原因：网页阅读智能提取已关闭）\nraw');
 assert.equal(calls,3);
 assert.equal(await run({url:input.url}),'URL：https://example.org\n状态：成功\nAI 提取：已关闭，已返回清洗全文（原因：网页阅读智能提取已关闭）\nraw');
 assert.equal(saveReading(settings).code,200);

 modelMode='missing';
 const missing=await run(input);
 assert.equal(missing,'URL：https://example.org\n状态：成功\nAI 提取：已降级，已返回清洗全文（原因：配置的提取模型不可用（local/example））\nraw');
 modelMode='throw';
 const thrown=await run(input);
 assert.ok(thrown.includes('AI 提取：已降级，已返回清洗全文（原因：模型请求异常）\nraw'));
 assert.ok(!thrown.includes('secret-key'));
 modelMode='length';
 const truncated=await run(input);
 assert.ok(truncated.includes('AI 提取：已降级，已返回清洗全文（原因：模型输出未完整结束（length））\nraw'));
 modelMode='no-match';
 const noMatch=await run(input);
 assert.equal(noMatch,'URL：https://example.org\n状态：成功\nAI 提取：已启用（local/example），无匹配内容\n未找到与问题匹配的页面内容。');
 assert.ok(!noMatch.includes('raw'));
 assert.equal(calls,6);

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
 for(const [next,status,code,retryable,window] of [
  ['search-timeout',504,'timeout','是','retryAfter=15秒'],
  ['search-maintenance',503,'upstream_unavailable','是','retryAfter=120秒'],
  ['search-plain-503',503,'service_unavailable','是',''],
  ['search-config',503,'not_configured','否',''],
  ['search-query',400,'upstream_rejected','否',''],
 ] as const){
  mode=next;
  const text=(await search.execute('id',{query:'example'},undefined,undefined,ctx)).content[0].text;
  assert.match(text,/^搜索失败：/);
  assert.match(text,new RegExp(`HTTP ${status}`));
  assert.match(text,new RegExp(`code=${code}`));
  assert.match(text,new RegExp(`retryable=${retryable}`));
  if(window)assert.ok(text.includes(window),text);
  if(window==='')assert.equal(text.includes('retryAfter='),false,text);
  assert.equal(text.includes('secret-provider'),false);
  assert.equal(text.includes('secret-key'),false);
 }
 mode='fetch-blocked';
 const blocked=await run(input);
 assert.match(blocked,/网页读取失败：不允许的查询参数：ref/);
 assert.match(blocked,/HTTP 400/);
 assert.match(blocked,/code=blocked_url/);
 assert.match(blocked,/retryable=否/);
 mode='success';
 console.log('PASS web tools: fixed loader/schema, off/on/off, batch, per-page status, extraction degradation, result filtering, structured errors');
}
