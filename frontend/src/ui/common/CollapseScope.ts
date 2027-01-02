// 过程块统一点击收起时，内部所有可展开消息共用的关闭信号；scope 变化即全部合上。
import {createContext,useContext,useEffect,useRef} from "react";

export const CollapseScope=createContext("");

export function useCollapseSignal(onCollapse:()=>void){
  const scope=useContext(CollapseScope);
  const seen=useRef(scope);
  const latest=useRef(onCollapse);
  latest.current=onCollapse;
  useEffect(()=>{
    if(seen.current===scope)return;
    seen.current=scope;
    latest.current();
  },[scope]);
}
