// Offline integration: one loader, fixed tool definitions, runtime preference changes.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {registerWebTools} from '../server/agent/web-tools.mts';
import {saveReading} from '../server/agent/web-reading.mts';
import type {ExtensionAPI} from '../server/agent/pi.mts';

if(!process.env.WEB_TEST_HOME){
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'web-tools-'));
 try{
  const child=await import('node:child_process').then(({spawn})=>new Promise<number| null>(resolve=>{
   const child=spawn(process.execPath,[import.meta.filename],{env:{...process.env,HOME:home,WEB_TEST_HOME:home},stdio:'inherit'});
   child.once('exit',code=>resolve(code));
  }));
  assert.equal(child,0);
 }finally{fs.rmSync(home,{recursive:true,force:true});}
}else{
 const home=process.env.WEB_TEST_HOME;
 assert.equal(os.homedir(),home);
 const registrations:Parameters<ExtensionAPI['registerTool']>[0][]=[];
 const request=async(path:'search'|'fetch',body:Record<string,string>,signal?:AbortSignal)=>{
  const response=await fetch(`http://search.test/${path}`,{method:'POST',body:JSON.stringify(body),signal});
  const raw=await response.text();
  let parsed:unknown={};
  if(raw){try{parsed=JSON.parse(raw);}catch{parsed={error:raw};}}
  const record=parsed as Record<string,unknown>;
  const code=typeof record.code==='string'?record.code:response.status===503?'service_unavailable':response.status===504?'timeout':response.status===429?'rate_limited':'http_error';
  return response.ok?{ok:true as const,data:parsed}:{ok:false as const,status:response.status,code,message:String(record.error??'error'),retryable:typeof record.retryable==='boolean'?record.retryable:response.status>=500||response.status===429,...(record.retryAfterSeconds===undefined?{}:{retryAfterSeconds:Number(record.retryAfterSeconds)})};
 };
 registerWebTools(tool=>registrations.push(tool),request);
 const web=registrations.find(t=>t.name==='web_fetch')!;
 const search=registrations.find(t=>t.name==='web_search')!;
 const original=structuredClone(web.parameters);
 let calls=0;
 let modelMode='ok';
 let modelRequest='';
 let modelSystem='';
 let modelOptions:any=null;
 let mode='success';
 const keywordMarkdown='Intro paragraph.\n\nDLC refunds and graphics.\n\nDedicated servers can be hosted by friends and use ports.\n\nMore unrelated licensing text.\n\nFinal unrelated footer.';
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
  if(mode==='long')return Response.json({markdown:'甲'.repeat(200),attempts:[]});
  if(mode==='keyword-page')return Response.json({markdown:keywordMarkdown,attempts:[]});
  return Response.json({provider:'internal',attempts:['secret'],markdown:'raw',results:[{url:'https://example.org',title:'Example',snippet:'public'}]});
 };
 const ctx={modelRegistry:{
  find:()=>modelMode==='missing'?undefined:{},
  complete:async(_model:unknown,req:{systemPrompt:string;messages:{content:string}[]},options:any)=>{
   calls++;
   modelSystem=req.systemPrompt;
   modelRequest=req.messages[0]!.content;
   modelOptions=options;
   if(modelMode==='throw')throw new Error('secret-key upstream failed');
   if(modelMode==='length')return {stopReason:'length',content:[{type:'text',text:'partial'}]};
   if(modelMode==='length-empty')return {stopReason:'length',content:[]};
   if(modelMode==='no-match')return {stopReason:'stop',content:[{type:'text',text:'NO_MATCH'}]};
   if(modelMode==='long-answer')return {stopReason:'stop',content:[{type:'text',text:'答'.repeat(100)}]};
   return {stopReason:'stop',content:[{type:'text',text:'answer'}]};
  },
 }};
 const input={url:'https://example.org',prompt:'private question'};
 const run=async(args:object)=>(await web.execute('id',args,undefined,undefined,ctx)).content[0].text;
 const settings={enabled:true,auto:false,threshold:1000,model:'local/example'};
 assert.equal(saveReading(settings).code,200);

 const full=await run(input);
 assert.equal(full,'URL：https://example.org\n状态：成功\n模式：full\nAI 提取：未调用（full 模式不调用 AI，prompt 需配合 mode=extract）\nraw');
 assert.equal(calls,0);
 assert.equal(modelRequest,'');

 const extracted=await run({...input,mode:'extract'});
 assert.equal(extracted,'URL：https://example.org\n状态：成功\n模式：extract\nAI 提取：已启用（local/example）\nanswer');
 assert.equal(calls,1);
 assert.ok(modelRequest.includes('private question'));
 assert.ok(modelRequest.includes('raw'));
 assert.ok(modelSystem.includes('verbatim'));
 assert.ok(modelSystem.includes('source links or URLs'));
 assert.equal(modelOptions.maxTokens,2048);

 const batch=await run({pages:[{...input,mode:'extract'},{url:input.url}]});
 assert.ok(batch.includes('[网页 1/2] https://example.org\n状态：成功\n模式：extract\nAI 提取：已启用（local/example）\nanswer'));
 assert.ok(batch.includes('[网页 2/2] https://example.org\n状态：成功\n模式：full\nAI 提取：未调用（full 模式不调用 AI）\nraw'));
 assert.equal(calls,2);

 mode='fetch-mixed';
 const mixed=await run({pages:[{url:'https://example.org',mode:'full'},{url:'https://blocked.example/doc'}]});
 assert.ok(mixed.includes('[网页 1/2] https://example.org\n状态：成功\n模式：full'));
 assert.ok(mixed.includes('[网页 2/2] https://blocked.example/doc\n状态：失败\n原因：网页读取失败：不允许的查询参数：ref（HTTP 400，code=blocked_url，retryable=否）'));
 assert.equal(calls,2);

 mode='keyword-page';
 const keyword=await run({url:'https://example.org',mode:'keyword',keywords:'dedicated servers'});
 assert.ok(keyword.includes('模式：keyword'));
 assert.ok(keyword.includes('AI 提取：未调用（keyword 模式不调用 AI）'));
 assert.ok(keyword.includes('匹配：1 段（含相邻上下文；关键词：dedicated servers）'));
 assert.ok(keyword.includes('Dedicated servers can be hosted by friends'));
 assert.ok(keyword.includes('DLC refunds and graphics'));
 assert.ok(!keyword.includes('Intro paragraph'));
 assert.ok(!keyword.includes('Final unrelated footer'));
 assert.equal(calls,2);
 const keywordMiss=await run({url:'https://example.org',mode:'keyword',keywords:['missing term']});
 assert.ok(keywordMiss.includes('匹配：未找到（关键词：missing term）'));
 assert.ok(keywordMiss.includes('未找到匹配关键词的页面内容。'));
 assert.equal(calls,2);
 const keywordMissing=await run({url:'https://example.org',mode:'keyword'});
 assert.ok(keywordMissing.includes('状态：失败\n原因：keyword 模式需要提供 keywords'));
 assert.equal(calls,2);
 const keywordTruncated=await run({url:'https://example.org',mode:'keyword',keywords:'dedicated servers',maxTokens:5});
 assert.ok(keywordTruncated.includes('模式：keyword'));
 assert.ok(keywordTruncated.includes('截断：达到 maxTokens=5 上限'));

 mode='long';
 const fullTruncated=await run({url:'https://example.org',maxTokens:10});
 assert.ok(fullTruncated.includes('模式：full'));
 assert.ok(fullTruncated.includes('截断：达到 maxTokens=10 上限（原文约 200 tokens）'));
 assert.ok(fullTruncated.includes('甲甲甲甲甲甲甲甲甲甲'));

 assert.equal(saveReading({...settings,enabled:false}).code,200);
 mode='success';
 const disabled=await run({...input,mode:'extract'});
 assert.equal(disabled,'URL：https://example.org\n状态：成功\n模式：full（请求 extract）\nAI 提取：已关闭，已返回清洗全文（原因：网页阅读智能提取已关闭）\nraw');
 assert.equal(calls,2);
 assert.equal(saveReading(settings).code,200);

 modelMode='missing';
 const missing=await run({...input,mode:'extract'});
 assert.equal(missing,'URL：https://example.org\n状态：成功\n模式：full（请求 extract）\nAI 提取：已降级，已返回清洗全文（原因：配置的提取模型不可用（local/example））\nraw');
 modelMode='throw';
 const thrown=await run({...input,mode:'extract'});
 assert.ok(thrown.includes('模式：full（请求 extract）\nAI 提取：已降级，已返回清洗全文（原因：模型请求异常）\nraw'));
 assert.ok(!thrown.includes('secret-key'));
 modelMode='length';
 const truncated=await run({...input,mode:'extract',maxTokens:30});
 assert.ok(truncated.includes('模式：extract\nAI 提取：已启用（local/example）\n截断：模型输出达到 maxTokens=30 上限\npartial'));
 assert.equal(modelOptions.maxTokens,30);
 assert.ok(!truncated.includes('\nraw'));
 modelMode='length-empty';
 const truncatedEmpty=await run({...input,mode:'extract',maxTokens:25});
 assert.ok(truncatedEmpty.includes('模式：full（请求 extract）'));
 assert.ok(truncatedEmpty.includes('AI 提取：已降级，已返回清洗全文（原因：模型输出达到 maxTokens=25 上限且无可用内容）\nraw'));
 modelMode='no-match';
 const noMatch=await run({...input,mode:'extract'});
 assert.equal(noMatch,'URL：https://example.org\n状态：成功\n模式：extract\nAI 提取：已启用（local/example），无匹配内容\n未找到与问题匹配的页面内容。');
 assert.ok(!noMatch.includes('raw'));
 modelMode='long-answer';
 const answerTruncated=await run({...input,mode:'extract',maxTokens:20});
 assert.ok(answerTruncated.includes('模式：extract\nAI 提取：已启用（local/example）\n截断：达到 maxTokens=20 上限'));
 assert.ok(!answerTruncated.includes('答'.repeat(21)));
 modelMode='ok';
 const beforeAuto=calls;
 assert.equal(saveReading({...settings,auto:true,threshold:1000}).code,200);
 mode='long';
 const autoInput={url:'https://example.org'};
 globalThis.fetch=((originalFetch)=>async(url,init)=>{
  if(mode==='auto-long')return Response.json({markdown:'甲'.repeat(1200),attempts:[]});
  return originalFetch(url,init);
 })(globalThis.fetch);
 mode='auto-long';
 const auto=await run(autoInput);
 assert.ok(auto.includes('模式：extract\nAI 提取：已启用（local/example）\nanswer'));
 assert.equal(calls,beforeAuto+1);
 assert.equal(saveReading(settings).code,200);

 assert.deepEqual(web.parameters,original);
 mode='success';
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
 const blocked=await run({url:input.url,prompt:input.prompt,mode:'extract'});
 assert.match(blocked,/网页读取失败：不允许的查询参数：ref/);
 assert.match(blocked,/HTTP 400/);
 assert.match(blocked,/code=blocked_url/);
 assert.match(blocked,/retryable=否/);
 mode='success';
 console.log('PASS web tools: fixed loader/schema, explicit modes, maxTokens, per-page status, extraction fallback, result filtering, structured errors');
}
