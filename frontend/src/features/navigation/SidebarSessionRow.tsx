// 侧栏共用会话行：圆角浮层容器，主按钮只负责跳转，待处理徽章是独立按钮，避免按钮嵌套。
import type {SessionRow} from "../../domain/protocol";
import {navigate} from "../../store/runtime";
import {useChatStore,useNavigationStore} from "../../store/stores";
import {Icon} from "../../ui/common/Icon";
import {PendingDetails,SessionMarks} from "../chat/SessionMarks";
import {Button} from "../../ui/common/Controls";

export function compactHomePath(value: string): string {
  return value.replace(/^(?:\/home\/[^/]+|\/Users\/[^/]+|\/root)(?=\/|$)/, "~").replace(/\/+$/, "");
}

export function SidebarSessionRow({row, subtitle, fallbackCwd}: {row: SessionRow; subtitle: string; fallbackCwd?: string}) {
  const live = useNavigationStore(s => s.statuses[row.path]);
  const active = useChatStore(s => s.session?.sessionFile === row.path);
  const cwd = row.cwd || fallbackCwd;
  const pending = live ? live.pending : row.pending;
  const phase = live?.phase ?? row.phase ?? (row.running ? "running" : row.interrupted ? "interrupted" : "ended");
  const title = row.name || row.firstMessage.trim().replace(/\s+/g, " ") || "新会话";
  const open = () => { if (cwd) navigate({screen: "chat", target: {cwd, sessionFile: row.path}}); };
  return <div className={`sidebar-session${active ? " active" : ""}`}>
    <Button className="nav-row session-row" type="button" data-path={row.path} aria-current={active ? "page" : undefined} disabled={!cwd} onClick={open}>
      <Icon slot="ui.chat" size={16}/>
      <span className="session-copy"><strong>{title}</strong><small>{subtitle}</small></span>
    </Button>
    <span className="sidebar-session-meta">
      <PendingDetails pending={pending} onOpen={open}/>
      <SessionMarks hideBadge phase={phase} pending={pending}/>
    </span>
  </div>;
}
