// 会话作用域的 Markdown 适配器：给 common/ 文档组件提供当前路由的文件解析与图片预览。
import {useMemo,type ReactNode} from "react";
import {MarkdownAdapterProvider} from "../../ui/common/markdownAdapter";
import {api} from "../../store/runtime";
import {notify,useNavigationStore,useOverlayStore} from "../../store/stores";

export function MarkdownSession({children}:{children:ReactNode}){
  const route=useNavigationStore(s=>s.route);
  const sessionFile=route.screen==="chat"?route.target.sessionFile:"sessionFile" in route?route.sessionFile:"";
  const adapter=useMemo(()=>({
    fileUrl:(path:string,delivery?:string)=>api.fileUrl(path,sessionFile,delivery),
    probeFile:async(url:string)=>{const response=await api.fileStatus(url);return {status:response.status,ok:response.ok};},
    openImage:(image:{src:string;alt:string;gallery?:{src:string;alt:string}[]})=>useOverlayStore.setState({image}),
    copy:(text:string)=>{void navigator.clipboard?.writeText(text).then(()=>notify("已复制"),()=>notify("无法访问剪贴板"));},
  }),[sessionFile]);
  return <MarkdownAdapterProvider adapter={adapter}>{children}</MarkdownAdapterProvider>;
}
