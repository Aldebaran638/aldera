// 居中对话框 / 手机端底部面板：同一套结构两种形态。
// 带暗遮罩，点遮罩或按 Esc 关闭，退场由 closing 触发（卸载时机留给调用方）。
import {useRef, type CSSProperties, type KeyboardEventHandler, type ReactNode, type Ref} from "react";
import {createPortal} from "react-dom";
import {useBackLayer} from "./useBackLayer";

export function ModalSheet({open, closing, onClose, onEscape, canDismiss, portal, className, overlayClassName, label, id, style, panelRef, tabIndex, onKeyDown, children}:{
  open: boolean;
  closing?: boolean;
  onClose: () => void;
  onEscape?: () => void;
  canDismiss?: boolean | (() => boolean);
  portal?: boolean;
  className?: string;
  overlayClassName?: string;
  label?: string;
  id?: string;
  style?: CSSProperties;
  panelRef?: Ref<HTMLElement>;
  tabIndex?: number;
  onKeyDown?: KeyboardEventHandler<HTMLElement>;
  children: ReactNode;
}){
  const close = useRef(onClose);
  close.current = onClose;
  const escape = useRef(onEscape ?? onClose);
  escape.current = onEscape ?? onClose;
  const panelNode = useRef<HTMLElement | null>(null);
  const allowed = () => typeof canDismiss === "function" ? canDismiss() : canDismiss !== false;
  useBackLayer({
    when: open,
    onClose: () => escape.current(),
    canDismiss: allowed,
    element: () => panelNode.current,
  });
  const setPanel = (node: HTMLElement | null) => {
    panelNode.current = node;
    if(typeof panelRef === "function") panelRef(node);
    else if(panelRef) (panelRef as {current: HTMLElement | null}).current = node;
  };
  if(!open) return null;
  const content = <div id={id} style={style} className={`overlay${closing?" closing":""}${overlayClassName?` ${overlayClassName}`:""}`}
    onClick={event => { if(event.target === event.currentTarget && allowed()) onClose(); }}>
    <section ref={setPanel} tabIndex={tabIndex} onKeyDown={onKeyDown} className={`term-panel${closing?" closing":""}${className?` ${className}`:""}`} role="dialog" aria-label={label}>{children}</section>
  </div>;
  return portal ? createPortal(content, document.body) : content;
}
