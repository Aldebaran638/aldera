// One session row's status marks: run phase (three states) and how much is waiting on the user.
// Both slots are always rendered so a flip never changes the row's height or shifts its text.
import {useEffect, useRef, useState} from "react";
import type {SessionPending,SessionPhase} from "../../domain/protocol";
import {StatusBadge,StatusDot,type StatusTone} from "../../ui/common/Status";
import {Popover} from "../../ui/overlays/Popover";

const PENDING_GROUPS = [
  ["questions", "待回答"],
  ["dialogs", "待确认"],
  ["reviews", "待审任务书"],
  ["blocked", "任务阻塞"],
  ["queue", "排队消息"],
] as const;

const PHASE_LABEL: Record<SessionPhase, string> = {running: "正在运行", ended: "已结束", interrupted: "异常中断"};
const PHASE_TONE: Record<SessionPhase, StatusTone> = {running: "ok", ended: "muted", interrupted: "err"};

export function pendingTotal(pending?: SessionPending): number {
  if (!pending) return 0;
  return pending.questions + pending.dialogs + pending.queue + pending.blocked + (pending.reviews ?? 0);
}

function urgentPending(pending: SessionPending): boolean {
  return (pending.blocked ?? 0) + (pending.dialogs ?? 0) > 0;
}

/** Waiting count opens an anchored list instead of expanding inside the row. */
export function PendingDetails({pending, onOpen}: {pending?: SessionPending; onOpen?: () => void}) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const count = pendingTotal(pending);
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    window.addEventListener("scroll", close, true);
    return () => window.removeEventListener("scroll", close, true);
  }, [open]);
  if (!pending || !count) return null;
  const rows = PENDING_GROUPS.filter(([key]) => (pending[key] ?? 0) > 0);
  return <>
    <button ref={anchor} type="button" className="pending-toggle" data-menu-anchor="true" aria-haspopup="dialog"
      aria-expanded={open} aria-label={`待处理 ${count} 项`}
      onClick={event => { event.stopPropagation(); setOpen(value => !value); }}>
      <StatusBadge tone={urgentPending(pending) ? "warn" : "active"} className="row-pending">{count > 99 ? "99+" : count}</StatusBadge>
    </button>
    <Popover open={open} onClose={() => setOpen(false)} anchorRef={anchor} className="pending-pop" label="待处理">
      <ul className="pending-list">
        {rows.map(([key, label]) => <li key={key}>
          <button type="button" className="pending-item" onClick={() => { setOpen(false); onOpen?.(); }}>
            <span>{label}</span><b>{pending[key]}</b>
          </button>
        </li>)}
      </ul>
    </Popover>
  </>;
}

/** Counts only say how many things wait on the user; the labels stay short so rows never grow. */
export function SessionMarks({phase, pending, hideBadge = false}: {phase: SessionPhase; pending?: SessionPending; hideBadge?: boolean}) {
  const count = pendingTotal(pending);
  const blocked = (pending?.dialogs ?? 0) > 0;
  // 前台审批/问题等待用户时，色点改为阻塞态；仍保留待处理数量徽标。
  const tone: StatusTone = blocked ? "warn" : PHASE_TONE[phase];
  const label = blocked ? "阻塞" : PHASE_LABEL[phase];
  return <span className="row-marks">
    <StatusDot tone={tone} pulse={!blocked && phase === "running"} label={label}/>
    {!hideBadge && pending && count > 0 && <StatusBadge tone={urgentPending(pending) ? "warn" : "active"} className="row-pending" label={`待处理 ${count} 项`}>{count > 99 ? "99+" : count}</StatusBadge>}
  </span>;
}
