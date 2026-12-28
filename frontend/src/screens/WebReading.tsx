// Execution-only web reading preferences. No chat store or session events.
import {useEffect,useState} from 'react';
import {api} from '../store/runtime';
import type {ReadingSettings} from '../transport/apiClient';
import {ListRow,Switch} from '../components/common/Atoms';
import {ChoiceSheet} from '../components/overlays/ChoiceSheet';

export function WebReading(){
 const [prefs,set]=useState<ReadingSettings>();
 const [models,options]=useState<{label:string;value:string}[]>([]);
 const [sheet,open]=useState<'model'|'threshold'>();
 const [busy,saving]=useState(false);
 const [error,warn]=useState('');
 useEffect(()=>{
  let live=true;
  void api.webReading().then(data=>{if(live)set(data);}).catch(()=>{if(live)warn('读取失败');});
  void api.models().then(data=>{if(live)options(data.models.map(m=>({value:`${m.provider}/${m.id}`,label:`${m.provider} · ${m.name}`})));}).catch(()=>{if(live)warn('模型列表不可用');});
  return ()=>{live=false;};
 },[]);
 const save=async(change:Partial<ReadingSettings>)=>{
  if(!prefs||busy)return;
  saving(true);warn('');
  try{set(await api.webReading({...prefs,...change}));}catch{warn('保存失败');}finally{saving(false);}
 };
 const thresholds=[4000,8000,12000,24000,48000,96000].map(n=>({label:`${n} 字符`,value:String(n)}));
 const model=sheet==='model';
 return <section className="settings-section reading-settings">
  <header className="settings-head"><h2>网页阅读</h2><Switch label="智能提取" checked={!!prefs?.enabled} disabled={busy||!prefs||(!prefs.enabled&&!prefs.model)} onChange={enabled=>void save({enabled})}/></header>
  {error&&<small role="status">{error}</small>}
  <div>
   <ListRow title="提取模型" subtitle={prefs?.model||'选择后可开启智能提取'} onClick={()=>{if(!busy&&prefs)open('model');}}/>
   <ListRow title="长网页自动提取" subtitle="关闭时仅按问题提取" right={<Switch label="长网页自动提取" checked={!!prefs?.auto} disabled={!prefs||busy} onChange={auto=>void save({auto})}/>}/>
   <ListRow title="长度阈值" meta={`${prefs?.threshold??'—'} 字符`} onClick={()=>{if(!busy&&prefs)open('threshold');}}/>
  </div>
  {sheet&&prefs&&<ChoiceSheet key={sheet} title={model?'提取模型':'长度阈值'} options={model?models:thresholds} value={model?prefs.model:String(prefs.threshold)} onPick={value=>void save(model?{model:value}:{threshold:Number(value)})} onClose={()=>open(undefined)}/>}
 </section>;
}
