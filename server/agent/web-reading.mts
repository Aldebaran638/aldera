// A local execution preference, never part of session state or prompt construction.
import {mkdirSync,readFileSync,renameSync,writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';

const dir=join(homedir(),'.pi-mobile');
const file=join(dir,'web-reading.json');
const defaults={enabled:false,model:'',auto:false,threshold:12000};

function valid(data:unknown):data is typeof defaults {
 if(!data || typeof data!=='object')return false;
 const p=data as Record<string,unknown>;
 return typeof p.enabled==='boolean' && typeof p.auto==='boolean' && typeof p.model==='string' &&
  (!p.enabled || /^[^\s/]+\/\S+$/.test(p.model)) && p.model.length<=512 &&
  typeof p.threshold==='number' && Number.isInteger(p.threshold) && p.threshold>=1000 && p.threshold<=120000;
}

export function readingSettings(){
 try{
  const data:unknown=JSON.parse(readFileSync(file,'utf8'));
  if(valid(data))return data;
 }catch{ /* Missing or unreadable preferences must never initiate model calls. */ }
 return defaults;
}

export function saveReading(data:unknown){
 if(!valid(data))return {code:400,body:{error:'请选择模型并检查字数阈值'}};
 const {enabled,model,auto,threshold}=data;
 const body={enabled,model,auto,threshold};
 mkdirSync(dir,{recursive:true,mode:0o700});
 writeFileSync(file+'.tmp',JSON.stringify(body),{mode:0o600});
 renameSync(file+'.tmp',file);
 return {code:200,body};
}
