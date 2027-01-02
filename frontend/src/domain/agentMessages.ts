import { type ChatItem, contentText, number, object, parseSkills, text, toolId } from "./chatModel";
import { type Image, type WirePart, imageSchema } from "./protocol";

export function contentParts(value:unknown):WirePart[] {
  if(!Array.isArray(value))return [];
  return value.flatMap((raw,i):WirePart[]=>{
    const p=object(raw);
    if(p?.type==="text" || p?.type==="thinking")return [{type:p.type,text:text(p.type==="text"?p.text:p.thinking),contentIndex:i}];
    if(p?.type==="toolCall"&&typeof p.id==="string"&&typeof p.name==="string")return [{type:"toolCall",toolCallId:p.id,toolName:p.name,args:p.arguments,parentToolCallId:text(p.parentToolCallId)||undefined,contentIndex:i}];
    return [];
  });
}
export function toolOutput(result:unknown) {
  if(typeof result==="string")return result;
  return contentText(object(result)?.content);
}
// 工具结果里的 image 块（读图工具）原样留给前端逐张看；实时事件直接带原图数据。
export function contentImages(value:unknown):Image[] {
  if(!Array.isArray(value))return [];
  return value.flatMap(part=>{
    if(object(part)?.type!=="image")return [];
    const image=imageSchema.safeParse(part);
    return image.success?[image.data]:[];
  });
}
export function agentItem(id:string, raw:unknown, historyId?:string):ChatItem|undefined {
  const m=object(raw);
  const timestamp=number(m?.timestamp);
  if(!m)return;
  switch(m.role){
    case "user":{
      const images=contentImages(m.content);
      const raw=contentText(m.content);
      const parsed=parseSkills(raw);
      return {id,timestamp,kind:"user",text:parsed.text,images,
        ...(historyId?{historyId}:{}),
        ...(parsed.skills.length>0?{skills:parsed.skills}:{}),raw};
    }
    case "assistant":{
      const model=text(m.model),provider=text(m.provider),stopReason=text(m.stopReason),errorMessage=text(m.errorMessage);
      return {id,timestamp,kind:"assistant",parts:contentParts(m.content),isStreaming:false,
        ...(historyId?{historyId}:{}),
        ...(model?{model}:{}),...(provider?{provider}:{}),
        ...(m.usage!==undefined&&m.usage!==null?{usage:m.usage}:{}),
        ...(stopReason?{stopReason}:{}),...(errorMessage?{errorMessage}:{})};
    }
    case "toolResult":{ if(typeof m.toolCallId!=="string")return undefined;
      const images=contentImages(m.content);
      return {id:toolId(m.toolCallId),timestamp,kind:"tool",toolCallId:m.toolCallId,name:text(m.toolName),args:undefined,output:contentText(m.content),details:m.details,...(images.length?{images}:{}),status:m.isError===true?"error":"ok",animate:false}; }
    case "custom":return m.display===true ? {id,timestamp,kind:"custom",customType:text(m.customType),text:contentText(m.content)} : undefined;
    case "bashExecution":return {id,timestamp,kind:"bash",command:text(m.command),output:text(m.output),exitCode:number(m.exitCode),excluded:m.excludeFromContext===true,status:m.cancelled===true||!!number(m.exitCode)?"error":"ok",cancelled:m.cancelled===true,truncated:m.truncated===true};
  }
}
