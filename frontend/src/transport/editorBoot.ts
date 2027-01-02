// VS Code supplies the workspace and credential once, outside the iframe URL.
import {routeHash} from '../domain/sessionRouter';
import {createApi} from './apiClient';

export function editorBoot(start:(cwd:string,token:string)=>void){
  const receive=async(event:MessageEvent<unknown>)=>{
    if(event.source!==window.parent||!/^vscode-webview:\/\/[\w-]+$|^https:\/\/[\w-]+\.vscode-cdn\.net$/.test(event.origin))return;
    const data=event.data;
    if(!data||typeof data!=='object'||!('cwd' in data)||!('token' in data))return;
    const {cwd,token}=data;
    if(typeof cwd!=='string'||!cwd||typeof token!=='string'||!token)return;
    window.removeEventListener('message',receive);
    try{
      const {sessions}=await createApi(()=>token).sessions(cwd);
      const latest=sessions.filter(row=>row.cwd===cwd).sort((a,b)=>Date.parse(b.modified)-Date.parse(a.modified))[0];
      const hash=routeHash(latest?{screen:'chat',target:{cwd,sessionFile:latest.path}}:{screen:'sessions',cwd});
      history.replaceState(null,'',hash);
      start(cwd,token);
      window.parent.postMessage('aldera:mounted',event.origin);
    }catch{window.parent.postMessage('aldera:failed',event.origin);}
  };
  window.addEventListener('message',receive);
  window.parent.postMessage('aldera:ready','*');
}
