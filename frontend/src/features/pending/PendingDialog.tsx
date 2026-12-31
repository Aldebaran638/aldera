import {useRef,useState,type FormEvent} from "react";
import type {ClientMessage,Dialog,QuestionAnswer} from "../../domain/protocol";
import {readQuestionInput,saveQuestionInput,type QuestionInput} from "../../store/questionInput";
import {send} from "../../store/runtime";
import {useChatStore,useOverlayStore} from "../../store/stores";
import {clampLevel,permittedLevels,thinkLabel} from "../composer/ThinkPicker";
import {MarkdownView} from "../chat/MarkdownView";
import {Icon} from "../../ui/common/Icon";
import {TextArea} from "../../ui/common/TextArea";
import {IconButton} from "../../ui/common/IconButton";
import {InlineBannerSheet} from "../../ui/overlays/InlineBannerSheet";
import {ChoiceSheet} from "../../ui/overlays/ChoiceSheet";
import {PlanGoals} from "../tasks/PlanGoals";
import "../tasks/tasks.css";
import "../tasks/planReview.css";
import {BatchQuestions} from "../inbox/BatchQuestions";
import {Button, Input} from "../../ui/common/Controls";

function PlanChoices({dialog,respond}:{dialog:Extract<Dialog,{type:"ui-select"}>;respond:(message:ClientMessage)=>void}){
  const models=useChatStore(s=>s.models);
  const [key,setKey]=useState(dialog.execution?.model??"");
  const [level,setLevel]=useState(dialog.execution?.thinkingLevel??"medium");
  // 模型与思考档位用自绘浮层（底座 ChoiceSheet），不用原生 <select>：手机 WebView 点了不展开。
  const [sheet,setSheet]=useState<"model"|"level">();
  const model=models.find(m=>`${m.provider}/${m.id}`===key);
  const board=useChatStore(s=>s.board);
  const draftId=dialog.execution?.draftId;
  const plan=board?.plan;
  const thinkingLevel=clampLevel(level,model);
  if(draftId&&(!plan||plan.id!==draftId||plan.revision!==board?.revision))return <p role="alert">任务表已变化，请关闭后重新核对草稿。</p>;
  const modelOptions=models.map(m=>({value:`${m.provider}/${m.id}`,label:`${m.name} · ${m.provider}`}));
  const levelOptions=permittedLevels(model).map(value=>({value,label:thinkLabel(value)}));
  return <>
    {draftId&&plan&&board&&<div><PlanGoals key={draftId} plan={plan} rows={board.project} sessionFile={dialog.sessionFile??""}/></div>}
    <div className="plan-picks">
      <div className="plan-field">
        <span className="plan-label">执行模型</span>
        <Button className="plan-pick" type="button" aria-haspopup="dialog" aria-label="执行模型" onClick={()=>setSheet("model")}>
          <span>{model?`${model.name} · ${model.provider}`:key||"请选择可用模型"}</span><Icon slot="ui.arrowDown" size={14}/>
        </Button>
      </div>
      <div className="plan-field">
        <span className="plan-label">思考强度</span>
        <Button className="plan-pick" type="button" aria-haspopup="dialog" aria-label="思考强度" onClick={()=>setSheet("level")}>
          <span>{thinkLabel(thinkingLevel)}</span><Icon slot="ui.arrowDown" size={14}/>
        </Button>
      </div>
    </div>
    {sheet==="model"&&<ChoiceSheet title="执行模型" value={key} options={modelOptions} onPick={setKey} onClose={()=>setSheet(undefined)}/>}
    {sheet==="level"&&<ChoiceSheet title="思考强度" value={thinkingLevel} options={levelOptions} onPick={value=>setLevel(value)} onClose={()=>setSheet(undefined)}/>}
    {dialog.options.map((choice,i)=><Button key={choice} className="dialog-opt" variant={i===1||choice==="压缩上下文并执行"?"primary":undefined} disabled={(i===1||choice==="压缩上下文并执行")&&!model}
      onClick={()=>respond((i===1||choice==="压缩上下文并执行")?{type:"ui-select-answer",id:dialog.id,sessionFile:dialog.sessionFile,value:{choice,model:key,thinkingLevel}}:
        {type:"ui-select-answer",id:dialog.id,sessionFile:dialog.sessionFile,value:choice})}>{draftId||dialog.options.length===4?choice:["留在计划模式","执行计划","继续修改"][i]}</Button>)}
  </>;
}

function DialogContent({dialog}:{dialog:Dialog}){
  const {id,sessionFile}=dialog;
  if(dialog.type==="ui-batch")return <BatchQuestions dialog={dialog} sessionFile={sessionFile??""}/>;
  const question=dialog.type==="ui-question"?dialog:undefined;
  const [restored]=useState(()=>question&&readQuestionInput(question));
  const [input,setInput]=useState<QuestionInput>(()=>{
    if(restored)return restored;
    const saved=question?.draft;
    const text=saved?.customAnswer||(!question?.options?.length?saved?.text:undefined)||"";
    return {answer:dialog.type==="ui-editor"?dialog.prefill??"":text,choice:saved?.selectedOptions??[],own:!!text};
  });
  const {answer,choice,own}=input;
  function change(patch:Partial<QuestionInput>){
    const next={...input,...patch};
    if(question)saveQuestionInput(question,next);
    setInput(next);
  }
  const sent=useRef(false);
  function respond(message:ClientMessage){
    if(sent.current||!send(message))return;
    sent.current=true;
    useOverlayStore.setState(s=>s.dialog===dialog?{dialog:undefined}:{});
  }
  function questionAnswer(status:QuestionAnswer["status"],options=choice){
    const reply={type:"ui-question-answer",id,sessionFile} as const;
    if(status==="cancelled"||status==="skipped"){respond({...reply,answer:{status}});return;}
    const custom=answer.trim();
    if(status==="deferred"){
      respond({...reply,answer:{status,draft:{selectedOptions:options,customAnswer:custom,text:answer}}});
      return;
    }
    // Draft indices are zero-based, but the model receives one-based option numbers.
    const selected=[...options].sort((a,b)=>a-b);
    const labels=selected.flatMap(index=>question?.options?.[index]?.label??[]);
    const text=[...labels,...(custom?[custom]:[])].join("\n");
    if(!question?.multiSelect){
      if(!selected.length){respond({...reply,answer:{status,answer:custom}});return;}
      respond({...reply,answer:{status,answer:text,option:selected[0]!+1,...(custom?{customAnswer:custom}:{})}});
      return;
    }
    respond({...reply,answer:{status,answer:text,options:selected.map(index=>index+1),...(custom?{customAnswer:custom}:{})}});
  }
  const cancel=()=>{
    if(question){questionAnswer("cancelled");return;}
    if(dialog.type==="ui-confirm"){respond({type:"ui-confirm-answer",id,sessionFile});return;}
    respond({type:dialog.type==="ui-select"?"ui-select-answer":dialog.type==="ui-editor"?"ui-editor-answer":"ui-input-answer",id,sessionFile});
  };
  const submit=(event:FormEvent)=>{
    event.preventDefault();
    if(question){if(answer.trim()||choice.length)questionAnswer("answered");}
    else if(dialog.type==="ui-input"||dialog.type==="ui-editor")respond({type:dialog.type==="ui-editor"?"ui-editor-answer":"ui-input-answer",id,sessionFile,value:answer});
  };
  return <InlineBannerSheet className={`read-width${dialog.type==="ui-select"&&dialog.execution?.draftId?" plan-review":""}`} label="交互问题">
    <header className="modal-header"><strong>{dialog.type==="ui-question"?dialog.question:dialog.title}</strong><span className="spacer"/><IconButton aria-label="关闭" onClick={cancel}><Icon slot="ui.x"/></IconButton></header>
    <div className="dialog-body">
      {restored&&<small className="muted" role="status">已恢复本机草稿，尚未提交。</small>}
      {question?.canDefer&&<small className="muted">后台问题 · 稍后回答会保存草稿。提交或跳过会通知 AI。</small>}
      {dialog.type==="ui-select"&&(dialog.execution?<PlanChoices dialog={dialog} respond={respond}/>:dialog.options.map((value,i)=><Button className="dialog-opt" key={i} onClick={()=>respond({type:"ui-select-answer",sessionFile,id,value})}>{value}</Button>))}
      {dialog.type==="ui-confirm"&&<><MarkdownView source={dialog.message} sessionFile={sessionFile??""}/><div className="page-actions"><Button variant="primary" onClick={()=>respond({type:"ui-confirm-answer",sessionFile,id,value:true})}>确认</Button><Button onClick={()=>respond({type:"ui-confirm-answer",sessionFile,id,value:false})}>取消</Button></div></>}
      {(dialog.type==="ui-input"||dialog.type==="ui-editor"||question)&&<form onSubmit={submit} className="dialog-form">
        {question?.options?.map((option,i)=><Button className="dialog-opt" key={i} type="button" aria-pressed={choice.includes(i)} onClick={()=>{
          change({choice:choice.includes(i)?choice.filter(index=>index!==i):question.multiSelect?[...choice,i]:[i]});
        }}><strong>{option.label}</strong>{option.description&&<small>{option.description}</small>}</Button>)}
        {question&&!!question.options?.length&&!own&&<Button type="button" onClick={()=>change({own:true})}>自定义回答</Button>}
        {dialog.type==="ui-editor"?<TextArea rows={6} aria-label="编辑内容" value={answer} onChange={event=>change({answer:event.target.value})}/>:(dialog.type==="ui-input"||question&&(!question.options?.length||own))&&<Input aria-label="回答" placeholder={dialog.type==="ui-input"?dialog.placeholder:undefined} value={answer} onChange={event=>change({answer:event.target.value})}/>}
        <div className="page-actions">
          <Button variant="primary" type="submit" disabled={!!question&&!choice.length&&!answer.trim()}>提交</Button>
          {question?.canDefer&&<Button type="button" onClick={()=>questionAnswer("deferred")}>稍后回答</Button>}
          {question&&<Button type="button" onClick={()=>questionAnswer("skipped")}>跳过</Button>}
        </div>
      </form>}
    </div>
  </InlineBannerSheet>;
}
export function PendingDialog({sessionFile}:{sessionFile:string}){
  const dialog=useOverlayStore(s=>s.dialog);
  // 旧消息可能不带会话归属；带了就必须属于当前会话，切走后不能盖在新会话上。
  const current=dialog&&(!dialog.sessionFile||dialog.sessionFile===sessionFile)?dialog:undefined;
  return current?<DialogContent dialog={current} key={`${current.sessionFile}:${current.id}`}/>:null;
}
