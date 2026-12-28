// 零占位悬浮滚动条：原生滚动条已全局隐藏（reset.css），这个组件在滚动容器内边缘
// 画一条绝对定位的滑块，滚动/悬停时轻显、静止后淡出，永不占布局宽度。
import {useEffect, useRef, useState, type ReactNode, type RefObject} from "react";

export function ScrollArea({className, scrollRef, children, label, id, tabIndex}: {
  className?: string;
  scrollRef?: RefObject<HTMLDivElement | null>;
  children: ReactNode;
  label?: string;
  id?: string;
  tabIndex?: number;
}) {
  const local = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const [thumb, setThumb] = useState<{top: number; height: number} | undefined>();
  const [visible, setVisible] = useState(false);

  const measure = () => {
    const el = scrollRef?.current ?? local.current;
    if (!el) return;
    const max = el.scrollHeight - el.clientHeight;
    if (max <= 0) { setThumb(undefined); setVisible(false); return; }
    const height = Math.max(28, (el.clientHeight * el.clientHeight) / el.scrollHeight);
    const top = (el.scrollTop / max) * (el.clientHeight - height);
    setThumb({top, height});
    setVisible(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setVisible(false), 900);
  };

  useEffect(() => {
    const el = scrollRef?.current ?? local.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => { observer.disconnect(); window.clearTimeout(timer.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const drag = (event: React.PointerEvent<HTMLDivElement>) => {
    const el = scrollRef?.current ?? local.current;
    if (!el || !thumb) return;
    event.preventDefault();
    const startY = event.clientY, startTop = el.scrollTop;
    const max = el.scrollHeight - el.clientHeight;
    const travel = el.clientHeight - thumb.height;
    const move = (moveEvent: PointerEvent) => {
      el.scrollTop = startTop + ((moveEvent.clientY - startY) / travel) * max;
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  return <div ref={scrollRef ?? local} id={id} tabIndex={tabIndex} className={`scroll-area${className ? ` ${className}` : ""}`}
    aria-label={label} onScroll={measure} onPointerEnter={measure} onPointerLeave={() => setVisible(false)}>
    {children}
    {thumb && <div className={`scroll-thumb${visible ? " is-visible" : ""}`} aria-hidden
      style={{top: thumb.top, height: thumb.height}} onPointerDown={drag}/>}
  </div>;
}