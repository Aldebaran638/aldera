// Unified plugin entry registry: hosts render approved entries by slot; the shell owns icons and layout.
import {Fragment,createContext,useContext,type ReactNode} from "react";
import {PluginLink} from "./PluginLink";
import type {PluginEntry,PluginSlot as Slot} from "../../domain/plugins";
import {entryKey,usePluginLayout} from "../../store/pluginLayout";

const PluginEntriesContext=createContext<PluginEntry[]>([]);
export function PluginEntriesProvider({entries,children}:{entries:PluginEntry[];children:ReactNode}){
  return <PluginEntriesContext.Provider value={entries}>{children}</PluginEntriesContext.Provider>;
}
export function usePluginEntries(slot?:Slot,override?:PluginEntry[]){
  const entries=useContext(PluginEntriesContext);
  const list=override??entries;
  return slot?list.filter(entry=>entry.slot===slot):list;
}
export function PluginSlot({slot,entries,className,iconOnly,terminal}:{slot:Slot;terminal?:ReactNode;entries?:PluginEntry[];className?:string;iconOnly?:boolean}){
  const all=usePluginEntries(undefined,entries);
  const prefs=usePluginLayout(state=>state.prefs),order=usePluginLayout(state=>state.order);
  const list=all
    .map((entry,index)=>({entry,index,key:entryKey(entry),pref:prefs[entryKey(entry)]}))
    .filter(({entry,pref})=>{
      if(pref?.hidden)return false;
      if(slot==="plus")return entry.slot==="plus"||(entry.slot==="composer"&&!!pref?.plus);
      return entry.slot===slot&&!(slot==="composer"&&pref?.plus);
    })
    .sort((left,right)=>(order[left.key]??10000+left.index)-(order[right.key]??10000+right.index));
  return <span className="plugin-slot" data-slot={slot} style={{fontVariantNumeric:"tabular-nums"}}>{list.map(({entry,key})=>key==="terminal.panel"?<Fragment key={key}>{terminal}</Fragment>:<PluginLink key={`${entry.plugin}.${entry.entry}`} page={entry} className={className} iconOnly={iconOnly}/>)}</span>;
}
