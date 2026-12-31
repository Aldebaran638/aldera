// 界面可见的返回按钮：与 Android 返回键、浏览器侧滑、Esc 共用 handleBack()，
// 只有栈里没有上一页（exit）时才走调用方给的兜底路由。业务页不得自己写返回箭头。
import {Icon} from "../common/Icon";
import {IconButton} from "../common/IconButton";
import {handleBack} from "./backStack";

export function BackButton({fallback, label = "返回", className, title}: {
  fallback: () => void;
  label?: string;
  className?: string;
  title?: string;
}) {
  return <IconButton className={className} title={title ?? label} aria-label={label}
    onClick={() => { if (handleBack() === "exit") fallback(); }}>
    <Icon slot="ui.arrowLeft"/>
  </IconButton>;
}