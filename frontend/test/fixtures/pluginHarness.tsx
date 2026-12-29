// Isolated browser harness for PluginSandbox; it exposes no host services or session data.
import {createRoot} from "react-dom/client";
import {useState} from "react";
import {PluginSandbox} from "../../src/components/plugins/PluginSandbox";

function harnessPage(){
  const json=(value:unknown)=>JSON.stringify(value);
  return `<!doctype html><body><p>fixture</p><img src="${location.origin}/img" alt=""><script>
const r={storage:"pending",fetch:"pending",worker:"pending",popup:"pending"};
window.__results=r;
window.addEventListener("message",e=>{if(e.data==="aldera:page:v1"&&e.ports[0]){const port=e.ports[0];window.__send=()=>port.postMessage("close");}});
try{window.parent.postMessage("close","*");}catch{}
try{localStorage.setItem("probe","x");r.storage="read";}catch{r.storage="blocked";}
try{const w=new Worker(${json(`${location.origin}/worker.js`)});r.worker=w?"created":"blocked";}catch{r.worker="blocked";}
try{const w=window.open(${json(`${location.origin}/popup`)});r.popup=w?"opened":"blocked";}catch{r.popup="blocked";}
try{fetch(${json(`${location.origin}/leak`)}).then(res=>r.fetch="status:"+res.status).catch(()=>r.fetch="blocked");}catch{r.fetch="blocked";}
try{top.location=${json(`${location.origin}/top`)};}catch{}
</script>`;
}

function PluginHarness(){
  const [html]=useState(harnessPage);
  const [open,setOpen]=useState(false);
  const [closed,setClosed]=useState(0);
  return <><button onClick={()=>setOpen(true)}>open plugin</button><p id="closed">{closed}</p>
    {open&&<PluginSandbox html={html} title="plugin frame" onClose={()=>{setClosed(n=>n+1);setOpen(false);}}/>}
  </>;
}

const root=document.getElementById("root")!;
createRoot(root).render(<PluginHarness/>);
