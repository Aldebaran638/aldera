// User layout preferences for plugin entries. Hidden/collapsed icons never disable a plugin.
import {create} from "zustand";

export type EntryLayout={hidden?:boolean;plus?:boolean};
type LayoutState={prefs:Record<string,EntryLayout>;order:Record<string,number>;setPref:(key:string,patch:EntryLayout)=>void;move:(keys:string[],index:number,delta:-1|1)=>void};
const KEY="pi-plugin-entry-layout";
function load():{prefs:Record<string,EntryLayout>;order:Record<string,number>}{
  try{
    const parsed=JSON.parse(localStorage.getItem(KEY)??"{}") as {prefs?:Record<string,EntryLayout>;order?:Record<string,number>};
    return {prefs:parsed.prefs&&typeof parsed.prefs==="object"?parsed.prefs:{},order:parsed.order&&typeof parsed.order==="object"?parsed.order:{}};
  }catch{return {prefs:{},order:{}};}
}
function save(prefs:Record<string,EntryLayout>,order:Record<string,number>){
  try{localStorage.setItem(KEY,JSON.stringify({prefs,order}));}catch{/* Optional persistence. */}
}
export const entryKey=(entry:{plugin:string;entry:string})=>`${entry.plugin}.${entry.entry}`;
export const usePluginLayout=create<LayoutState>()(set=>({
  ...load(),
  setPref:(key,patch)=>set(state=>{
    const prefs={...state.prefs,[key]:{...state.prefs[key],...patch}};
    if(!prefs[key]?.hidden&&!prefs[key]?.plus)delete prefs[key];
    save(prefs,state.order);
    return {prefs};
  }),
  move:(keys,index,delta)=>set(state=>{
    const target=index+delta;
    if(index<0||target<0||target>=keys.length)return {};
    const ordered=[...keys];
    const [item]=ordered.splice(index,1);
    if(!item)return {};
    ordered.splice(target,0,item);
    const order={...state.order};
    ordered.forEach((key,position)=>{order[key]=position;});
    save(state.prefs,order);
    return {order};
  }),
}));
