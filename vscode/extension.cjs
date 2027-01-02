// Workspace extension: VS Code owns the tunnel, Aldera owns the entire chat UI.
const vscode = require('vscode');
const {readFile} = require('node:fs/promises');
const {homedir} = require('node:os');
const {join} = require('node:path');
const {randomBytes} = require('node:crypto');

function workspacePath(){
  const editor = vscode.window.activeTextEditor;
  const folder = (editor && vscode.workspace.getWorkspaceFolder(editor.document.uri)) || vscode.workspace.workspaceFolders?.[0];
  return folder?.uri.fsPath;
}

function activate(context){
  let view, generation = 0, lastFolder;
  async function connect(){
    if (!view) return;
    const attempt = ++generation;
    const panel = view.webview;
    const cwd = workspacePath();
    lastFolder = cwd;
    if (!cwd){ panel.html = '<p>请先在 VS Code 打开一个工作区文件夹。</p>'; return; }
    try {
      const uri = await vscode.env.asExternalUri(vscode.Uri.parse('http://127.0.0.1:4781/'));
      const url = new URL(uri.toString());
      if (url.protocol !== 'http:' || !['localhost','127.0.0.1','[::1]'].includes(url.hostname) || url.pathname !== '/') throw new Error('Not a loopback tunnel');
      if (generation !== attempt) return;
      panel.html = shell(url.origin);
    } catch {
      if (generation === attempt) panel.html = '<p>无法建立本地转发，请检查 Remote SSH 连接后点刷新。</p>';
    }
  }
  context.subscriptions.push(vscode.window.registerWebviewViewProvider('aldera.chat',{
    resolveWebviewView(current){
      view = current;
      current.webview.options = {enableScripts:true,localResourceRoots:[]};
      const listener = current.webview.onDidReceiveMessage(async message=>{
        if (message !== 'ready' || current !== view || !lastFolder) return;
        const attempt = generation;
        const token = await readFile(join(homedir(),'.pi-mobile','token'),'utf8').catch(()=> '');
        if (attempt === generation) await current.webview.postMessage({token:token.trim(),cwd:lastFolder});
      });
      current.onDidDispose(()=>{listener.dispose();if(view === current){generation++;view = undefined;}});
      return connect();
    },
  },{webviewOptions:{retainContextWhenHidden:true}}),
  vscode.commands.registerCommand('aldera.reload',connect),
  vscode.workspace.onDidChangeWorkspaceFolders(connect),
  vscode.window.onDidChangeActiveTextEditor(editor=>{
    if (editor && vscode.workspace.getWorkspaceFolder(editor.document.uri) && lastFolder !== workspacePath()) void connect();
  }));
}

function shell(origin){
  const nonce = randomBytes(18).toString('hex');
  return `<!doctype html><html lang="zh"><head>
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src ${origin}; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'">
    <style nonce="${nonce}">body{margin:0;padding:0}iframe{display:block;width:100%;height:100vh;border:0}p{position:absolute;inset:0;margin:0;padding:16px;background:var(--vscode-sideBar-background)}</style>
    </head><body><iframe title="Aldera" referrerpolicy="no-referrer" allow="clipboard-read; clipboard-write"></iframe><p>正在连接 Aldera…</p>
    <script nonce="${nonce}">
      const api = acquireVsCodeApi(), frame = document.querySelector('iframe'), status = document.querySelector('p');
      const timeout = setTimeout(()=>{status.textContent='请确认工作区主机的 Aldera 已更新并正在监听 4781，然后点刷新。';},15000);
      window.addEventListener('message',event=>{
        if(event.source===frame.contentWindow && event.origin==='${origin}'){
          if(event.data==='aldera:ready') api.postMessage('ready');
          if(event.data==='aldera:mounted'){clearTimeout(timeout);status.hidden=true;}
          if(event.data==='aldera:failed'){clearTimeout(timeout);status.textContent='会话读取失败，请检查 Aldera 登录状态后刷新。';}
        }else if(event.data?.cwd){
          if(!event.data.token){clearTimeout(timeout);status.textContent='未读取到主机上的 Aldera 令牌。';return;}
          frame.contentWindow.postMessage(event.data,'${origin}');
        }
      });
      frame.src='${origin}/?editor=vscode';
    </script></body></html>`;
}
module.exports = {activate};
