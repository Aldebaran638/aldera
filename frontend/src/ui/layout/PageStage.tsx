// 非聊天页的阅读舞台：内容统一收敛在居中阅读列里，宽屏不摊大饼。
// <main> 是不滚动的外层，ScrollArea 内层视口（.page-scroll）负责滚动并带悬浮滚动条；
// 路由滚动恢复按 .page-scroll 定位。id 保留给路由与测试定位。
import type {ReactNode} from "react";
import {ScrollArea} from "./ScrollArea";

export function PageStage({id, className, children}:{id?: string; className?: string; children: ReactNode}){
  return <main id={id} className={`page-stage${className ? ` ${className}` : ""}`}>
    <ScrollArea viewportClassName="page-scroll">
      <div className="page-stage-inner">{children}</div>
    </ScrollArea>
  </main>;
}