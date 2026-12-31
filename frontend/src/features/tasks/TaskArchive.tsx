// 已归档是任务面板里的二级视图：按归档时的结果区分完成与部分完成，还原仍只由用户触发。
import type {Task} from "../../domain/taskBoard";
import {Disclosure} from "../../ui/common/Disclosure";
import {Icon} from "../../ui/common/Icon";
import {Button} from "../../ui/common/Controls";

export function TaskArchive({rows,restore}:{rows:Task[];restore:(ids:string[])=>void}){
  if(rows.length===0)return <div className="task-empty">
    <Icon slot="ui.toolOk" size={26} className="ic task-empty-mark"/>
    <p>还没有归档的任务</p>
    <small>归档后它会出现在这里，随时可以还原。</small>
  </div>;
  return <div className="task-arch-scroll">
    <div className="task-arch">
      {rows.map(item=><Disclosure key={item.id} className={`task-arch-item${item.archiveResult==="done"?" is-done":" is-partial"}`} summary={<>
        <Icon slot={item.archiveResult==="done"?"ui.toolOk":"ui.toolRunning"} size={14}/>
        <span className="task-arch-text">{item.text}</span>
        <small className="task-arch-tag">{item.archiveResult==="done"?"已完成":"部分完成"}</small>
        {/* 还原按钮在 summary 里：点它不要顺带展开或收起详情。 */}
        <Button type="button" onClick={event=>{event.preventDefault();event.stopPropagation();restore([item.id]);}}>还原</Button>
        <Icon slot="ui.arrowDown" size={14} className="chev"/>
      </>}>
        {item.outcome&&<p className="task-outcome">{item.outcome}</p>}
        {item.result&&<p className="task-outcome">{item.result}</p>}
        {!!item.acceptance?.length&&<ul className="task-accept">{item.acceptance.map((criterion,index)=><li key={index} data-passed={item.checks?.[index]?.passed}>
          <Icon slot={item.checks?.[index]?.passed?"ui.toolOk":"ui.toolRunning"} size={14}/><span>{criterion}</span>
        </li>)}</ul>}
      </Disclosure>)}
    </div>
    {rows.length>1&&<Button type="button" onClick={()=>restore(rows.map(row=>row.id))}>全部还原</Button>}
  </div>;
}