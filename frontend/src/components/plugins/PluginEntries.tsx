// Unified plugin entry registry: hosts render approved entries by slot; the shell owns icons and layout.
import {createContext,useContext,type ReactNode} from "react";
import {PluginLink} from "./PluginLink";
import type {PluginEntry,PluginSlot as Slot} from "../../domain/plugins";

const PluginEntriesContext=createContext<PluginEntry[]>([]);
export function PluginEntriesProvider({entries,children}:{entries:PluginEntry[];children:ReactNode}){
  return <PluginEntriesContext.Provider value={entries}>{children}</PluginEntriesContext.Provider>;
}
export function usePluginEntries(slot?:Slot,override?:PluginEntry[]){
  const entries=useContext(PluginEntriesContext);
  const list=override??entries;
  return slot?list.filter(entry=>entry.slot===slot):list;
}
export function PluginSlot({slot,entries,className,iconOnly}:{slot:Slot;entries?:PluginEntry[];className?:string;iconOnly?:boolean}){
  const list=usePluginEntries(slot,entries);
  return <span className="plugin-slot" style={{fontVariantNumeric:"tabular-nums"}}>{list.map(entry=><PluginLink key={`${entry.plugin}.${entry.entry}`} page={entry} className={className} iconOnly={iconOnly}/>)}</span>;
}
