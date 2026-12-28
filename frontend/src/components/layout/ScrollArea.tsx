// 零占位悬浮滚动条：原生滚动条已全局隐藏（reset.css）。外层是不滚动的锚定容器，
// 内层视口负责滚动，悬浮滑块挂在外层里——页面滚多远滑块都不出可视区，且永不占布局宽度。
import {useEffect, useRef, useState, type ReactNode, type RefObject} from "react";

export function ScrollArea({className, viewportClassName, scrollRef, children, id, tabIndex, "aria-label": ariaLabel}: {
  className?: string;
  viewportClassName?: string;
  scrollRef?: RefObject<HTMLDivElement | null>;
  children: ReactNode;
  id?: string;
  tabIndex?: number;
  "aria-label"?: string;
}) {
  const local = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const dragging = useRef(false);
  const [thumb, setThumb] = useState<{top: number; height: number} | undefined>();
  const [visible, setVisible] = useState(false);
  const viewport = () => scrollRef?.current ?? local.current;

  const measure = () => {
    const el = viewport();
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
    const el = viewport();
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => { observer.disconnect(); window.clearTimeout(timer.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const drag = (event: React.PointerEvent<HTMLDivElement>) => {
    const el = viewport();
    if (!el || !thumb) return;
    const max = el.scrollHeight - el.clientHeight;
    const travel = el.clientHeight - thumb.height;
    if (travel <= 0 || max <= 0) return;
    event.preventDefault();
    dragging.current = true;
    setVisible(true);
    const startY = event.clientY, startTop = el.scrollTop;
    const move = (moveEvent: PointerEvent) => {
      el.scrollTop = startTop + ((moveEvent.clientY - startY) / travel) * max;
    };
    const up = () => {
      dragging.current = false;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      measure();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  return <div className={`scroll-area${className ? ` ${className}` : ""}`}>
    <div ref={scrollRef ?? local} id={id} tabIndex={tabIndex} aria-label={ariaLabel}
      className={`scroll-viewport${viewportClassName ? ` ${viewportClassName}` : ""}`}
      onScroll={measure} onPointerEnter={measure}
      onPointerLeave={() => { if (!dragging.current) setVisible(false); }}>
      {children}
    </div>
    {thumb && <div className={`scroll-thumb${visible ? " is-visible" : ""}`} aria-hidden
      style={{top: thumb.top, height: thumb.height}} onPointerDown={drag}/>}
  </div>;
}