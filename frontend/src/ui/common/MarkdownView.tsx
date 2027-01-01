import {memo,useMemo,useState,isValidElement,type ReactNode} from "react";
import Markdown,{defaultUrlTransform,type Components} from "react-markdown";
import remarkGfm from "remark-gfm";
import {balanceFences,summaryMarkdown} from "../../domain/markdown";
import {highlight,languageOf} from "../../domain/highlight";
import {Icon} from "./Icon";
import {IconButton} from "./IconButton";
import {useMarkdownAdapter, type MarkdownAdapter} from "./markdownAdapter";
export type {ImageTarget, MarkdownAdapter} from "./markdownAdapter";
import "./media.css";

const imagePattern=/\.(png|jpe?g|gif|webp|bmp|svg|avif)$/i;
function fileCategory(path:string){
  const name=path.split("/").at(-1)?.toLowerCase()??"";
  if(imagePattern.test(name))return "image";
  if(/\.pdf$/.test(name))return "pdf";
  if(/\.(zip|gz|tar|7z|rar)$/.test(name))return "archive";
  if(/\.(mp3|wav|m4a|ogg|flac)$/.test(name))return "audio";
  if(/\.(mp4|m4v|mkv|mov|webm|ogv|ogg)$/i.test(name))return "video";
  if(/\.(docx?|odt)$/.test(name))return "word";
  if(/\.(xlsx?|ods)$/.test(name))return "sheet";
  if(/\.(pdf|pptx?|odp)$/.test(name))return "slides";
  if(/\.(jsonl?|ya?ml|ini|xml|toml|csv)$/.test(name))return "data";
  if(/\.(txt|md|log)$/.test(name))return "text";
  if(/^(dockerfile|makefile|\.gitignore)$|\.(js|mjs|ts|tsx|py|sh|cpp|rs|css|html|java)$/.test(name))return "code";
  return "generic";
}
export function FileLink({path,adapter,children,deliveryFor}:{path:string;adapter:MarkdownAdapter;children:ReactNode;deliveryFor?:DeliveryFor}){
  const delivery=deliveryFor?.(path);
  const url=adapter.fileUrl(path,delivery);
  const category=fileCategory(path);
  const label=plain(children)||path.split('/').at(-1)||'文件';
  if(category==='image'||imagePattern.test(label))return <ImageButton key={url} src={url} alt={label||'图片'} probe adapter={adapter}/>;
  if(category==='video'&&adapter.renderVideo)return <>{adapter.renderVideo({path,src:url,alt:label,delivery})}</>;
  return <a className="file-dl" href={url} download><Icon slot={`file.${category}`}/><span>{children}</span></a>;
}
export function ImageButton({src,alt,probe=false,adapter}:{src:string;alt:string;probe?:boolean;adapter:MarkdownAdapter}){
  const [failure,setFailure]=useState('');
  const [attempt,setAttempt]=useState(0);
  return <span className="media-preview">
    {failure?<button className="ui-btn" onClick={()=>{setFailure('');setAttempt(n=>n+1);}}>{failure} · 重试</button>:
      <button className="image-button" onClick={event=>{
        const gallery=Array.from(event.currentTarget.closest('.md')?.querySelectorAll<HTMLImageElement>('.image-button img')??[],img=>({src:img.getAttribute('src')??'',alt:img.alt}));
        adapter.openImage({src,alt,gallery});
      }}><img key={attempt} loading="lazy" src={src} alt={alt||'图片'} onError={()=>{
        setFailure('图片无法加载');
        if(probe&&adapter.probeFile)void adapter.probeFile(src).then(response=>{
          if(response.status===404)setFailure(current=>current?'文件不存在':'');
          else if(!response.ok)setFailure(current=>current?`图片请求失败 (${response.status})`:'');
          else setFailure(current=>current?'无法解码图片':'');
        }).catch(()=>setFailure(current=>current?'网络连接失败':''));
      }}/></button>}
  </span>;
}
type DeliveryFor=(path:string)=>string|undefined;
function mediaUrl(value:string,adapter:MarkdownAdapter,deliveryFor?:DeliveryFor){
  if(!value.startsWith("file:"))return value;
  let path=value.slice(5);try{path=decodeURIComponent(path);}catch{/* Keep literal path. */}
  // A recorded delivery opens its saved copy; a loose file link still reads the current file.
  return adapter.fileUrl(path,deliveryFor?.(path));
}
function plain(children:ReactNode):string {
  if(typeof children==="string")return children;
  if(Array.isArray(children))return children.map(plain).join("");
  return isValidElement<{children?:ReactNode}>(children)?plain(children.props.children):"";
}
// 这两个 prop 必须是稳定引用：每次渲染新建数组/函数会让 remark 重新建处理器。
const remarkPlugins=[remarkGfm];
const urlTransform=(url:string)=>url.startsWith("file:")?url:defaultUrlTransform(url);

// 代码块着色：token 拼回等于原文，选中复制、搜索都不受影响。
function CodeBody({code,language}:{code:string;language:string}){
  const tokens=useMemo(()=>highlight(code,languageOf(language)),[code,language]);
  return <code>{tokens.map((token,index)=>token.kind==="plain"?token.text:<span key={index} className={`syn-${token.kind}`}>{token.text}</span>)}</code>;
}

// components 里每条都是自定义组件类型。如果每次渲染新建这些函数，react-markdown 会把
// 它们当成新类型整棵重建——流式每吐一个字代码块就被卸载重挂（动画重播、滚动复位、疯狂闪烁）。
function markdownComponents(adapter:MarkdownAdapter,deliveryFor?:DeliveryFor):Components{
  return {
    a:({href,children})=>{
      if(!href)return <span>{children}</span>;
      if(href.startsWith("file:")){
        let path=href.slice(5);try{path=decodeURIComponent(path);}catch{/* Keep literal path. */}
        return <FileLink path={path} adapter={adapter} deliveryFor={deliveryFor}>{children}</FileLink>;
      }
      return <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>;
    },
    img:({src,alt})=>typeof src==="string"&&src?<ImageButton key={src} src={mediaUrl(src,adapter,deliveryFor)} alt={alt??"图片"} probe={src.startsWith('file:')} adapter={adapter}/>:null,
    pre:({children})=>{
      const language=isValidElement<{className?:string}>(children)?(children.props.className??"").replace(/^language-/,""):"";
      const code=plain(children);
      return <div className="codeblock"><div className="codeblock-head"><span>{language||"代码"}</span><IconButton aria-label="复制代码" onClick={()=>adapter.copy(code)}><Icon slot="ui.copy" size={16}/></IconButton></div><pre><CodeBody code={code} language={language}/></pre></div>;
    },
  };
}

export const MarkdownView=memo(function MarkdownView({source,summary=false,adapter,deliveryFor}:{source:string;summary?:boolean;adapter?:MarkdownAdapter;deliveryFor?:DeliveryFor}){
  const fallback=useMarkdownAdapter();
  const active=adapter??fallback;
  const components=useMemo(()=>markdownComponents(active,deliveryFor),[active,deliveryFor]);
  return <div className="md"><Markdown skipHtml remarkPlugins={remarkPlugins} urlTransform={urlTransform} components={components}>{balanceFences(summary?summaryMarkdown(source):source)}</Markdown></div>;
});
