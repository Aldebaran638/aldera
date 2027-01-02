// 终端式输入历史：首行 ↑ 翻旧、末行 ↓ 翻新并回到草稿；浏览期间保留未发送草稿、指令模式与光标。
import {useEffect,useRef,type KeyboardEvent} from "react";

export type InputHistoryEntry={text:string;bang:0|1|2};
type Browse={entries:InputHistoryEntry[];index:number;draft:{text:string;bang:0|1|2;caret:number}};

type CaretLines={first:boolean;last:boolean};
const MIRROR_PROPS=["font-family","font-size","font-weight","font-style","font-variant","font-stretch","letter-spacing","word-spacing","line-height","text-align","text-transform","text-indent","white-space","overflow-wrap","word-break","hyphens","tab-size","box-sizing","padding-top","padding-right","padding-bottom","padding-left","border-top-width","border-right-width","border-bottom-width","border-left-width","border-top-style","border-right-style","border-bottom-style","border-left-style"];
// 软换行的单行文本在 textarea 里会占多行；用镜像节点量出光标所在的视觉行，量不到时退回 \n 判断。
function caretVisualLines(el:HTMLTextAreaElement,value:string,caret:number):CaretLines{
  const fallback={first:!value.slice(0,caret).includes("\n"),last:!value.includes("\n",caret)};
  if(typeof window==="undefined"||typeof document==="undefined"||!document.body)return fallback;
  const rect=el.getBoundingClientRect();
  if(rect.width<=0||rect.height<=0)return fallback;
  const cs=getComputedStyle(el);
  if(cs.display==="none"||cs.visibility==="hidden")return fallback;
  const mirror=document.createElement("div");
  mirror.setAttribute("aria-hidden","true");
  for(const prop of MIRROR_PROPS)mirror.style.setProperty(prop,cs.getPropertyValue(prop));
  mirror.style.position="absolute";
  mirror.style.top="0";
  mirror.style.left="-99999px";
  mirror.style.visibility="hidden";
  mirror.style.pointerEvents="none";
  mirror.style.width=`${rect.width}px`;
  mirror.style.height="auto";
  mirror.style.minHeight="0";
  mirror.style.maxHeight="none";
  mirror.style.overflow="visible";
  mirror.style.margin="0";
  mirror.textContent=value.slice(0,caret);
  const marker=document.createElement("span");
  marker.textContent="\u200b";
  mirror.append(marker,document.createTextNode(value.slice(caret)));
  document.body.append(mirror);
  try{
    const mr=mirror.getBoundingClientRect(),markerRect=marker.getBoundingClientRect();
    const px=(name:string)=>parseFloat(cs.getPropertyValue(name))||0;
    const borderTop=px("border-top-width"),borderBottom=px("border-bottom-width");
    const padTop=px("padding-top"),padBottom=px("padding-bottom");
    const lineHeight=px("line-height")||px("font-size")*1.2||16;
    const contentHeight=mr.height-borderTop-borderBottom-padTop-padBottom;
    if(mr.height<=0||contentHeight<=0||lineHeight<=0)return fallback;
    const line=Math.round((markerRect.top-mr.top-borderTop-padTop)/lineHeight);
    const lines=Math.max(1,Math.round(contentHeight/lineHeight));
    return {first:line<=0,last:line>=lines-1};
  }catch{return fallback;}finally{mirror.remove();}
}

export function useInputHistory({entries,sessionFile,text,bang,sent,textarea,update}:{
  entries:InputHistoryEntry[];
  sessionFile:string;
  text:string;
  bang:0|1|2;
  sent:number;
  textarea:{current:HTMLTextAreaElement|null};
  update:(patch:{text:string;bang:0|1|2})=>void;
}){
  const browsing=useRef<Browse|undefined>(undefined);
  // 换会话或消息确认发出后，下一次 ↑ 从最新历史重新开始。
  useEffect(()=>{browsing.current=undefined;},[sessionFile,sent]);
  const apply=(entry:InputHistoryEntry,caret=entry.text.length)=>{
    update({text:entry.text,bang:entry.bang});
    requestAnimationFrame(()=>{
      const element=textarea.current;if(!element)return;
      const position=Math.min(caret,entry.text.length);
      element.focus();element.setSelectionRange(position,position);
    });
  };
  const onKeyDown=(event:KeyboardEvent<HTMLTextAreaElement>)=>{
    if((event.key!=="ArrowUp"&&event.key!=="ArrowDown")||event.shiftKey||event.ctrlKey||event.metaKey||event.altKey||event.nativeEvent.isComposing)return false;
    const element=event.currentTarget;
    if(element.selectionStart!==element.selectionEnd)return false;
    const caret=element.selectionStart;
    const current=browsing.current;
    if(event.key==="ArrowDown"&&!current)return false;
    // 多行（含软换行）里上下键先走光标；只有视觉首行 ↑ 和视觉末行 ↓ 才进历史。
    const lines=caretVisualLines(element,element.value,caret);
    const edge=event.key==="ArrowUp"?lines.first:lines.last;
    if(!edge)return false;
    const list=current?.entries??entries;
    if(event.key==="ArrowUp"&&!list.length)return false;
    event.preventDefault();
    if(event.key==="ArrowUp"){
      const index=current?current.index-1:list.length-1;
      if(index>=0){
        browsing.current={entries:list,index,draft:current?.draft??{text,bang,caret}};
        apply(list[index]!);
      }
    }else if(current){
      if(current.index<list.length-1){
        browsing.current={...current,entries:list,index:current.index+1};
        apply(list[current.index+1]!);
      }else{
        browsing.current=undefined;
        apply(current.draft,current.draft.caret);
      }
    }
    return true;
  };
  const reset=()=>{browsing.current=undefined;};
  return {onKeyDown,reset};
}
