// 清单管理是低频动作的二级页：导入、导出、历史任务书与迁移待复核都收在这里，不再占首屏。
import type {TaskBoard} from "../../domain/taskBoard";
import {Disclosure} from "../../ui/common/Disclosure";
import {Icon} from "../../ui/common/Icon";
import {TaskBookView} from "./TaskBookView";
import {Button} from "../../ui/common/Controls";

export function TaskManage({board,exportMarkdown,importList}:{board:TaskBoard;exportMarkdown:()=>void;importList:()=>void}){
  const book=board.book;
  return <div className="task-arch-scroll">
    <div className="task-arch">
      <Button className="task-manage-line" type="button" onClick={importList}><Icon slot="ui.doc" size={16}/><span>导入项目清单</span></Button>
      <Button className="task-manage-line" type="button" onClick={exportMarkdown}><Icon slot="ui.download" size={16}/><span>导出 Markdown</span></Button>
    </div>
    {book&&<Disclosure className="book-history task-manage-book" summary={<><Icon slot="ui.doc" size={14}/><span>历史任务书 · {book.id} v{book.version}（仅供查看）</span><Icon slot="ui.arrowDown" size={14} className="chev"/></>}>
      <TaskBookView book={book}/>
    </Disclosure>}
    {!!board.review?.length&&<Disclosure className="task-manage-book task-manage-review" summary={<><Icon slot="ui.info" size={14}/><span>迁移待复核 · {board.review.length} 项</span><Icon slot="ui.arrowDown" size={14} className="chev"/></>}>
      {board.review.map(row=><p key={row.id}><b>{row.id}</b> · {row.reason}<br/><small>{row.status&&`旧文档：${row.status} · `}{row.original}</small></p>)}
    </Disclosure>}
  </div>;
}