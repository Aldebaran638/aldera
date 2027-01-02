// 每个会话的输入历史：只记发送成功的文本，像终端历史一样可在输入框上下翻，刷新或重开后仍在。
export type InputHistoryEntry={text:string;bang:0|1|2};

const LIMIT=200,BYTES=200*1024;
const key=(sessionFile:string)=>`aldera-input-history:${sessionFile}`;

// localStorage 属于外部持久化输入：坏数据或旧版本条目直接跳过，不能信任字段形状。
function isEntry(value:unknown):value is InputHistoryEntry{
  if(!value||typeof value!=="object")return false;
  const entry=value as Record<string,unknown>;
  return typeof entry.text==="string"&&(entry.bang===0||entry.bang===1||entry.bang===2);
}

export function readInputHistory(sessionFile:string):InputHistoryEntry[]{
  try{
    const raw:unknown=JSON.parse(localStorage.getItem(key(sessionFile))??"[]");
    return Array.isArray(raw)?raw.filter(isEntry):[];
  }catch{return[];}
}

export function rememberInput(sessionFile:string,text:string,bang:0|1|2){
  if(!text.trim())return;
  const list=readInputHistory(sessionFile);
  const last=list.at(-1);
  if(last?.text===text&&last.bang===bang)return;
  list.push({text,bang});
  while(list.length>LIMIT)list.shift();
  let serialized=JSON.stringify(list);
  while(serialized.length>BYTES&&list.length>1){list.shift();serialized=JSON.stringify(list);}
  try{localStorage.setItem(key(sessionFile),serialized);}catch{/* 配额满或禁用存储时只是没有历史，不影响发送。 */}
}
