// One isolated Mobile process, loopback model, real browser gateway and cookie-backed test site.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { once } from 'node:events';
import test from 'node:test';
import { createGateway } from '../apps/browser-gateway/test/helpers.ts';
import { createAgentSession, SessionManager } from '../server/agent/pi.mts';
import { MobileCollaboration } from '../server/agent/collaboration.mts';
import { Handoff } from '../server/sessions/handoff.mts';
import { PluginRuntime } from '../server/plugins/runtime.mts';
import { localBundle } from '../server/plugins/local-bundle.mts';
import { GatewayBrowserHost } from '../server/browser/gateway-host.mts';
import { fixture } from './plugin-fixture.mts';

test('one host: chat, browser login, scoped AI, removal, chat and reinstall', {timeout:120000}, async t => {
  const root=fixture(t).root;
  process.env.PI_OFFLINE='1';
  process.env.PI_CODING_AGENT_DIR=root;
  const runtime=new PluginRuntime(fixture(t));
  const gw=await createGateway({env:{HOME:root,CHROME_BIN:process.env.CHROME_BIN ?? `${process.env.HOME}/.local/opt/microsoft-edge/msedge/msedge`}});
  t.after(async()=>{await runtime.disable('browser');await gw.cleanup()});
  const host=new GatewayBrowserHost(()=>runtime.connection('browser'));
  const prompts=[];
  const accountRequests=[];
  const server=http.createServer(async(req,res)=>{
    if(req.url==='/login'){
      res.writeHead(200,{'Set-Cookie':'test=private-cookie; HttpOnly; Path=/','Content-Type':'text/html'});
      return res.end('<title>Signed in</title><p>Welcome</p>');
    }
    if(req.url==='/account'){
      const valid=req.headers.cookie?.includes('test=private-cookie');
      res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store'});
      accountRequests.push(valid);
      return res.end(`<title>${valid?'Authenticated':'Guest'}</title><button>Account</button>`);
    }
    if(req.url==='/files'){
      res.writeHead(200,{'Content-Type':'text/html'});
      return res.end('<meta name="viewport" content="width=device-width"><input type="file" style="position:fixed;top:0;left:0;width:100%;height:100%">');
    }
    if(req.url==='/download'){
      res.writeHead(200,{'Content-Type':'text/html'});
      return res.end('<meta name="viewport" content="width=device-width"><a style="position:fixed;inset:0" href="/report" download>Report</a>');
    }
    if(req.url==='/report'){
      res.writeHead(200,{'Content-Disposition':'attachment; filename=report.txt','Content-Type':'text/plain'});
      return res.end('private-download');
    }
    if(req.url==='/selection'){
      res.writeHead(200,{'Content-Type':'text/html'});
      return res.end('<input autofocus value="clipboard-private"><input type="password"><input readonly><input disabled>');
    }
    if(req.method!=='POST')return res.writeHead(404).end();
    let raw='';for await(const data of req)raw+=data;
    prompts.push(JSON.parse(raw));
    res.writeHead(200,{'Content-Type':'text/event-stream'});
    for(const choice of [{delta:{role:'assistant',content:'ok'},finish_reason:null},{delta:{},finish_reason:'stop'}]){
      res.write(`data: ${JSON.stringify({id:'r',object:'chat.completion.chunk',model:'probe',created:1,choices:[{index:0,...choice}]})}\n\n`);
    }
    res.end('data: [DONE]\n\n');
  }).listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>{server.closeAllConnections();server.close()});
  const base=`http://127.0.0.1:${server.address().port}`;
  fs.writeFileSync(path.join(root,'models.json'),JSON.stringify({providers:{stub:{baseUrl:base+'/v1',api:'openai-completions',apiKey:'fixture',models:[{id:'probe'}]}}}));
  fs.writeFileSync(path.join(root,'settings.json'),JSON.stringify({defaultProvider:'stub',defaultModel:'probe'}));
  async function open(){
    const manager=SessionManager.create(root,path.join(root,'sessions'));
    const {session}=await createAgentSession({cwd:root,agentDir:root,sessionManager:manager});
    const mobile=new MobileCollaboration(root,()=>()=>{},runtime.access);
    const install=session.setInteractiveHooks.bind(session);
    let hooks;
    session.setInteractiveHooks=value=>{hooks=value;install(value)};
    await mobile.attach(session,new Handoff());
    mobile.setPermissionMode('allow');
    t.after(()=>{mobile.detach();session.dispose()});
    return {session,call:(tool,input={})=>hooks.tool.execute('test',{action:`browser.${tool}`,input})};
  }
  const first=await open();
  await first.session.prompt('before');
  assert.equal(prompts.length,1);
  await assert.rejects(first.call('tabs',{action:'list'}),/unavailable/);
  const bytes=fs.readFileSync(new URL('../apps/browser-gateway/aldera/browser.plugin.json',import.meta.url));
  const {source,pin}=localBundle('browser.plugin.json',bytes.toString('base64'));
  async function install(){
    runtime.install(source,bytes,pin);
    await runtime.connectExternal('browser',{transport:'http',origin:gw.base},gw.token);
    assert.equal(runtime.entries().length,0);
    assert.deepEqual(runtime.access.grantedTools('browser'),[]);
    runtime.grantPage('browser','browser',['network:request']);
    assert.equal(runtime.entries()[0].slot,'composer');
  }
  await install();
  const sid=first.session.sessionId;
  await host.restore(sid);
  await host.takeover(sid,'phone');
  await host.humanOpen(sid,'phone',base+'/login');
  await assert.rejects(host.takeover(sid,'other'));
  await assert.rejects(host.humanCopy(sid,'other'));
  const original=host.state(sid).activeId;
  await host.humanOpen(sid,'phone','about:blank');
  const second=host.state(sid).activeId;
  assert.notEqual(original,second);
  assert.equal(host.state(sid).pages.length,2);
  await host.activateSync(sid,original,'phone');
  await host.humanClose(sid,'phone',second);
  assert.equal(host.state(sid).activeId,original);
  console.log('PASS human new tab, switch and close without replacing original');
  const binding=host.sessions.get(sid);
  const external=await gw.api('POST',`/api/v1/sessions/${binding.gw}/human/tabs`,{url:base+'/account',controllerToken:binding.controllerToken});
  assert.equal(external.status,200);
  await host.pollDownloads(sid,binding);
  assert.equal(host.state(sid).activeId,external.body.tab.id);
  await host.humanClose(sid,'phone',external.body.tab.id);
  console.log('PASS externally created tab is reflected in the controller session');
  await host.humanNavigate(sid,'phone',base+'/selection');
  const fields=await host.fields(sid,'phone',original);
  assert.equal(fields.length,2);
  assert.ok(fields.every(rect=>rect.length===4&&rect.every(Number.isFinite)));
  assert.deepEqual(await host.fields(sid,'other',original),[]);
  for(const action of ['fields','select-all']){
    const route=`/api/v1/sessions/${binding.gw}/human/${action}`;
    assert.equal((await gw.api('POST',route,{tabId:original,controllerToken:'wrong'})).status,403);
  }
  await host.humanInput(sid,'phone',{kind:'selectAll'});
  assert.equal(await host.humanCopy(sid,'phone'),'clipboard-private');
  console.log('PASS controller-only field geometry and actual select-all without inserting a character');
  const choose=Promise.withResolvers(),download=Promise.withResolvers();
  host.onTransfer=(session,client,id,event)=>{
    const transfer={session,client,id,event};
    if(event.kind==='choose')choose.resolve(transfer);
    if(event.kind==='download')download.resolve(transfer);
  };
  await host.humanNavigate(sid,'phone',base+'/files');
  const click=y=>host.humanInput(sid,'phone',{kind:'click',x:60/390,y:y/780});
  await click(40);
  async function transfer(result,label){
    let timer;
    try {
      return await Promise.race([result.promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error(label+' timeout')),15000)})]);
    } finally {clearTimeout(timer)}
  }
  const pick=await transfer(choose,'chooser');
  assert.equal(pick.client,'phone');
  assert.equal(pick.session,sid);
  const upload=client=>host.upload(sid,client,pick.id,pick.event.ticket,'note.txt',Buffer.from('private-upload').toString('base64'));
  await assert.rejects(upload('other'));
  await upload('phone');
  await assert.rejects(upload('phone'));
  await host.humanNavigate(sid,'phone',base+'/download');
  await click(140);
  const file=await transfer(download,'download');
  assert.equal(file.client,'phone');
  assert.equal(file.session,sid);
  assert.equal(Buffer.from(file.event.data,'base64').toString(),'private-download');
  console.log('PASS controller-only upload and download, wrong client and replay rejected');
  await host.release(sid,'phone');
  await assert.rejects(first.call('snapshot'),/unavailable/);
  console.log('PASS initial chat, install, human-only login, second controller rejected, private copy');
  runtime.grantTool('browser','open',['network:request']);
  runtime.grantTool('browser','snapshot',['network:request']);
  runtime.grantTool('browser','screenshot',['network:request']);
  const fresh=await open();
  await assert.rejects(first.call('snapshot'),/unavailable/);
  await assert.rejects(fresh.call('tabs',{action:'list'}),/unavailable/);
  const opened=await fresh.call('open',{url:base+'/account'});
  assert.match(opened.content[0].text,/account/);
  assert.match((await fresh.call('snapshot')).content[0].text,/Account/);
  assert.equal((await fresh.call('screenshot')).details.content[0].mimeType,'image/jpeg');
  runtime.revokeTool('browser','snapshot');
  await assert.rejects(fresh.call('snapshot'),/revoked/);
  await runtime.disable('browser');
  assert.deepEqual(runtime.entries(),[]);
  await assert.rejects(fresh.call('open',{url:base+'/login'}),/revoked/);
  await runtime.uninstall('browser');
  assert.deepEqual(runtime.status(),[]);
  await first.session.prompt('after');
  assert.equal(prompts.length,2);
  assert.deepEqual(prompts[0].tools,prompts[1].tools);
  assert.deepEqual(prompts[0].messages[0],prompts[1].messages[0]);
  console.log('PASS real tool_use grant, scope, revoke, disable, uninstall, same chat and frozen prefix');
  await install();
  const restored=new GatewayBrowserHost(()=>runtime.connection('browser'));
  await restored.restore(sid);
  const previousFiles=[];
  restored.onTransfer=(_session,_client,_page,event)=>previousFiles.push(event.kind);
  await restored.takeover(sid,'phone');
  const before=accountRequests.length;
  await restored.humanNavigate(sid,'phone',base+'/account');
  assert.ok(accountRequests.length>before && accountRequests.at(-1)===true, 'new account request must carry the original HttpOnly cookie');
  await restored.pollDownloads(sid,restored.sessions.get(sid));
  assert.deepEqual(previousFiles,[]);
  await restored.release(sid,'phone');
  await assert.rejects(fresh.call('open',{url:base+'/login'}),/revoked/);
  const logs=await gw.api('GET','/api/v1/logs');
  assert.equal(logs.status,200);
  const records=JSON.stringify([logs.body,gw.logs(),runtime.details(),prompts,first.session.sessionManager.getEntries(),fresh.session.sessionManager.getEntries()]);
  for(const marker of ['clipboard-private','private-cookie','private-upload','private-download']){
    assert.ok(!records.includes(marker) && !records.includes(Buffer.from(marker).toString('base64')), 'private marker leaked');
  }
  console.log('PASS reinstall retains test login, no inherited AI permissions or clipboard/cookie in chat and logs');
});
