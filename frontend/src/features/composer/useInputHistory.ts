// 终端式输入历史：首行 ↑ 翻旧、末行 ↓ 翻新并回到草稿；浏览期间保留未发送草稿、指令模式与光标。
import {useEffect,useRef,type KeyboardEvent} from "react";
import {readInputHistory,type InputHistoryEntry} from "../../store/inputHistory";

type Browse={entries:InputHistoryEntry[];index:number;draft:{text:string;bang:0|1|2;caret:number}};

export function useInputHistory({sessionFile,text,bang,sent,textarea,update}:{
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
    // 多行输入里上下键先走光标；只有首行 ↑ 和末行 ↓ 才进历史。
    const edge=event.key==="ArrowUp"?!text.slice(0,caret).includes("\n"):!text.includes("\n",caret);
    if(!edge)return false;
    const current=browsing.current;
    if(event.key==="ArrowDown"&&!current)return false;
    const entries=current?.entries??readInputHistory(sessionFile);
    if(event.key==="ArrowUp"&&!entries.length)return false;
    event.preventDefault();
    if(event.key==="ArrowUp"){
      const index=current?current.index-1:entries.length-1;
      if(index>=0){
        browsing.current={entries,index,draft:current?.draft??{text,bang,caret}};
        apply(entries[index]!);
      }
    }else if(current){
      if(current.index<entries.length-1){
        browsing.current={...current,entries,index:current.index+1};
        apply(entries[current.index+1]!);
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
