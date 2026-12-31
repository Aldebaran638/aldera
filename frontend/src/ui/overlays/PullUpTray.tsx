// 输入区托盘：贴着输入区顶边上沿，从底边往上掀开。
// 只做纯竖直展开，不做位移与缩放——托盘和输入区是一体的，浮空飘过来就散了。
import {useRef, type ReactNode} from "react";
import {useBackLayer} from "./useBackLayer";

export function PullUpTray({className, closing, onClose, label, id, children}:{
  className?: string;
  closing?: boolean;
  onClose?: () => void;
  label?: string;
  id?: string;
  children: ReactNode;
}){
  const root = useRef<HTMLDivElement>(null);
  useBackLayer({when: !!onClose, onClose: onClose ?? (() => {}), canDismiss: () => !closing, element: () => root.current});
  return <div ref={root} id={id} className={`pull-tray${closing?" closing":""}${className?` ${className}`:""}`} role="dialog" aria-label={label}>
    <div className="tray-body">{children}</div>
  </div>;
}
