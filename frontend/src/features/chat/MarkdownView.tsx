// 聊天业务包装：把会话文件解析、图片预览与复制提示注入通用 Markdown 渲染器。
import {useMemo,type ReactNode} from "react";
import {api} from "../../store/runtime";
import {notify,useOverlayStore} from "../../store/stores";
import {FileLink as BaseFileLink,ImageButton as BaseImageButton,MarkdownView as BaseMarkdownView,type MarkdownAdapter} from "../../ui/common/MarkdownView";
import {copyToClipboard} from "../../ui/common/clipboard";
import {VideoAttachment} from "../media/VideoAttachment";

type DeliveryFor=(path:string)=>string|undefined;

function useAdapter(sessionFile?:string,deliveryFor?:DeliveryFor):MarkdownAdapter{
  return useMemo(()=>({
    fileUrl:(path,delivery)=>api.fileUrl(path,sessionFile??"",delivery),
    probeFile:async url=>{const response=await api.fileStatus(url);return {status:response.status,ok:response.ok};},
    openImage:image=>useOverlayStore.setState({image}),
    copy:text=>{void copyToClipboard(text).then(ok=>notify(ok?"已复制":"无法访问剪贴板"));},
    renderVideo:video=><VideoAttachment path={video.path} sessionFile={sessionFile??""} alt={video.alt} delivery={video.delivery}/>,
  }),[sessionFile,deliveryFor]);
}

export function MarkdownView({source,sessionFile,summary,deliveryFor}:{source:string;sessionFile?:string;summary?:boolean;deliveryFor?:DeliveryFor}){
  const adapter=useAdapter(sessionFile,deliveryFor);
  return <BaseMarkdownView source={source} summary={summary} adapter={adapter} deliveryFor={deliveryFor}/>;
}
export function FileLink({path,sessionFile,children,deliveryFor}:{path:string;sessionFile?:string;children:ReactNode;deliveryFor?:DeliveryFor}){
  const adapter=useAdapter(sessionFile,deliveryFor);
  return <BaseFileLink path={path} adapter={adapter} deliveryFor={deliveryFor}>{children}</BaseFileLink>;
}
export function ImageButton({src,alt,probe}:{src:string;alt:string;probe?:boolean}){
  const adapter=useAdapter();
  return <BaseImageButton src={src} alt={alt} probe={probe} adapter={adapter}/>;
}
