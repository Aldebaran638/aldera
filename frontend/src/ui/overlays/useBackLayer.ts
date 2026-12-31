// 业务浮层接入统一返回栈的唯一钩子：打开时入栈，关闭或卸载时出栈。
import {useEffect, useRef} from "react";
import {pushBackLayer} from "./backStack";

export function useBackLayer({when = true, onClose, canDismiss, element}:{
  when?: boolean;
  onClose: () => void;
  canDismiss?: () => boolean;
  element?: () => HTMLElement | null;
}) {
  const close = useRef(onClose);
  close.current = onClose;
  const dismiss = useRef(canDismiss);
  dismiss.current = canDismiss;
  const root = useRef(element);
  root.current = element;
  useEffect(() => {
    if (!when) return;
    return pushBackLayer({
      close: () => close.current(),
      canDismiss: () => (dismiss.current ? dismiss.current() : true),
      element: () => root.current?.() ?? null,
    });
  }, [when]);
}
