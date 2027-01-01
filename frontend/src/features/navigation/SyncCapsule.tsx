// 会话同步中的居中胶囊：当前主题的吉祥物加载态 + 一句短文案，不做骨架屏。
// 默认主题走 AlderaMark loading 动画；自带 π 皮肤的主题走主题 π 图标与 piMotion。
import {useRef} from "react";
import {useTheme} from "../../theme/themeEngine";
import {usePiMotion} from "../../theme/piMotion";
import {DEFAULT_THEME} from "../../theme/defaultTheme";
import {AlderaMark} from "../../ui/common/AlderaMark";
import {Icon} from "../../ui/common/Icon";
import {StatusDot} from "../../ui/common/Status";
import {Button} from "../../ui/common/Controls";

export function SyncCapsule({problem,onRetry}:{problem?:string;onRetry:()=>void}){
  const defaultTheme=useTheme(s=>s.active.id===DEFAULT_THEME.id);
  const mark=useRef<HTMLSpanElement>(null);
  usePiMotion(mark,"loading");
  return <main className="sync-stage" role="status">
    <div className={`sync-capsule${problem?" has-problem":""}`}>
      {problem?<StatusDot tone="err"/>:<span ref={mark} className="sync-mark" aria-hidden="true">{defaultTheme?<AlderaMark size={26} state="loading" showPlate={false}/>:<Icon slot="pi" pi size={26} view={48} stroke={4.6}/>}</span>}
      <span className="sync-text">{problem??"正在同步会话"}</span>
      {problem&&<Button className="sync-retry" onClick={onRetry}>重试</Button>}
    </div>
  </main>;
}
