// 全屏沙箱/子页框架：带 role=dialog，自动接入统一返回栈；写操作面板请用 ModalSheet。
import {useRef, type ReactNode} from "react";
import {useBackLayer} from "./useBackLayer";

export function AppFrame({label, onClose, className, children}:{
  label: string;
  onClose: () => void;
  className?: string;
  children: ReactNode;
}){
  const root = useRef<HTMLDivElement>(null);
  useBackLayer({onClose, element: () => root.current});
  return <div ref={root} className={`screen-layer${className ? ` ${className}` : ""}`} role="dialog" aria-label={label}>{children}</div>;
}
