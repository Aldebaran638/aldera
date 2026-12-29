// Browser chrome remains mounted when control changes; keystrokes stay inside the focused surface.
import {useEffect,useRef,useState,type PointerEvent,type KeyboardEvent} from 'react';
import {send} from '../../store/runtime';
import {useAuthStore,useOverlayStore} from '../../store/stores';
import {Button,Input} from '../common/Controls';
import {Icon} from '../common/Icon';
import {IconButton} from '../common/IconButton';
import {ModalSheet} from '../overlays/ModalSheet';
import {Popover} from '../overlays/Popover';
import {BrowserUpload} from './BrowserUpload';
import './browser.css';

export function BrowserPanel({close,closing}:{close:()=>void;closing?:boolean}){
 const pages=useOverlayStore(s=>s.browserPages);
 const id=useOverlayStore(s=>s.browserActiveId);
 const controller=useOverlayStore(s=>s.browserController);
 const frame=useOverlayStore(s=>s.browserFrame);
 const error=useOverlayStore(s=>s.browserError);
 const online=useAuthStore(s=>s.connection==='online');
 const taken=online&&controller==='self'&&!closing;
 const [menu,setMenu]=useState(false);
 const [wide,zoom]=useState(false);
 const anchor=useRef<HTMLButtonElement>(null);
 const keyboard=useRef<HTMLInputElement>(null);
 const composition=useRef(false);
 const fields=useRef<[number,number,number,number][]>([]);
 const gesture=useRef<{x:number;y:number;scroll:boolean;timer:number;held:boolean}|undefined>(undefined);
 const address=useRef<HTMLInputElement>(null);
 const active=pages.find(p=>p.id===id);
 const url=active?.url==='about:blank'?'':active?.url??'';
 useEffect(()=>{
  if(!online)return;
  send({type:'browsers'});send({type:'browser-subscribe'});
  return ()=>{send({type:'browser-unsubscribe'});useOverlayStore.setState({browserController:'ai'})};
 },[online]);
 useEffect(()=>{
  setMenu(false);zoom(false);composition.current=false;fields.current=[];
  function update(e:Event){if(e instanceof CustomEvent)fields.current=e.detail}
  window.addEventListener('pi-browser-fields',update);
  document.querySelector('.browser-tab.on')?.scrollIntoView?.({block:'nearest',inline:'nearest'});
  if(taken&&active?.url==='about:blank')address.current?.focus();
  return ()=>{window.removeEventListener('pi-browser-fields',update);clearTimeout(gesture.current?.timer);gesture.current=undefined};
 },[id,taken]);
 function text(value:string){if(taken&&value&&id&&useOverlayStore.getState().browserActiveId===id)send({type:'browser-input',id,kind:'text',text:value})}
 function copy(){if(taken&&id)send({type:'browser-human-copy',id})}
 function key(event:KeyboardEvent<HTMLInputElement>){
  if(!taken||event.nativeEvent.isComposing||composition.current||event.key==='Unidentified')return;
  if(event.ctrlKey||event.metaKey){
   const k=event.key.toLowerCase();
   if(k==='c'){event.preventDefault();copy()}
   if(k==='a'){event.preventDefault();send({type:'browser-input',id,kind:'selectAll'})}
   return;
  }
  if(/^(Enter|Backspace|Delete|Tab|PageDown|PageUp|Home|End|Arrow\w+)$/.test(event.key)){
   event.preventDefault();send({type:'browser-input',id,kind:'key',key:event.key});
  }
 }
 function pointer(e:PointerEvent<HTMLImageElement>,kind:string){
  if(!taken||e.button===2)return;
  const img=e.currentTarget,r=img.getBoundingClientRect();
  const x=Math.min(1,Math.max(0,(e.clientX-r.left)/r.width)),y=Math.min(1,Math.max(0,(e.clientY-r.top)/r.height));
  if(kind==='mouseDown'){e.preventDefault();img.setPointerCapture?.(e.pointerId)}
  if(e.pointerType==='touch'){
   if(kind==='mouseDown'){
    const timer=window.setTimeout(()=>{if(gesture.current){gesture.current.held=true;setMenu(true)}},550);
    gesture.current={x,y,timer,scroll:false,held:false};return;
   }
   const g=gesture.current;if(!g)return;
   if(kind==='mouseMove'){
    if(!g.held&&(g.scroll||Math.hypot((x-g.x)*r.width,(y-g.y)*r.height)>6)){
     clearTimeout(g.timer);g.scroll=true;
     send({type:'browser-input',id,kind:'wheel',x,y,dx:(g.x-x)*.65,dy:(g.y-y)*1.3});g.x=x;g.y=y;
    }return;
   }
   clearTimeout(g.timer);gesture.current=undefined;
   if(g.held||g.scroll||kind==='cancel')return;
   kind='click';
  }
  if(kind==='mouseMove'&&!e.buttons)return;
  if(kind==='mouseDown'||kind==='click'){e.preventDefault();
   if(e.pointerType!=='touch'||fields.current.some(([l,t,r,b])=>x>=l&&x<=r&&y>=t&&y<=b))keyboard.current?.focus({preventScroll:true});
   else keyboard.current?.blur();}
  send({type:'browser-input',id,kind:kind==='cancel'?'mouseUp':kind,x,y,button:'left'});
 }
 function add(){send({type:'browser-human-open',url:'about:blank'})}
 function quit(){if(taken)send({type:'browser-release'});close()}
 return <ModalSheet portal open closing={closing} onClose={quit} id="browser-modal" overlayClassName={`term-overlay browser-overlay${taken?' browser-takeover':''}`} label="浏览器">
  <header className="browser-bar">
   <span className={`browser-owner${taken?' human':''}`} role="status" aria-label={taken?'你接管中':controller==='other'?'其他设备接管中':'AI 操作中'}/>
   <IconButton disabled={!taken||!id} aria-label="后退" onClick={()=>send({type:'browser-human-history',direction:'back',id})}><Icon slot="ui.arrowLeft"/></IconButton>
   <IconButton disabled={!taken||!id} aria-label="前进" onClick={()=>send({type:'browser-human-history',direction:'forward',id})}><Icon slot="ui.arrowRight"/></IconButton>
   <IconButton disabled={!taken||!id} aria-label="刷新" onClick={()=>send({type:'browser-human-reload',id})}><Icon slot="refresh"/></IconButton>
   <form className="browser-address" onSubmit={e=>{
    e.preventDefault();const value=address.current?.value.trim();if(!taken||!value)return;
    const target=/^[a-z][\w+.-]*:/i.test(value)&&!/^localhost:\d/i.test(value)?value:'https://'+value;
    send(id?{type:'browser-human-navigate',id,url:target}:{type:'browser-human-open',url:target});address.current?.blur();
   }}>
    <Input key={id+':'+url+':'+taken} ref={address} readOnly={!taken} aria-label="当前标签网址" defaultValue={url} onFocus={e=>e.target.select()} autoCapitalize="none" autoComplete="off" placeholder="输入网址" inputMode="url" enterKeyHint="go"/>
    <IconButton type="submit" disabled={!taken} aria-label="打开"><Icon slot="ui.arrowRight"/></IconButton>
   </form>
   <IconButton disabled={!taken} aria-label="新建标签页" onClick={add}><Icon slot="ui.plus"/></IconButton>
   <IconButton ref={anchor} data-menu-anchor disabled={!taken||!id} aria-label="网页菜单" onClick={()=>setMenu(v=>!v)}><Icon slot="ui.moreV"/></IconButton>
   <Button disabled={!online||controller==='other'} onClick={()=>send({type:taken?'browser-release':'browser-takeover'})}>{taken?'交还':controller==='other'?'旁观':'接管'}</Button>
   <IconButton aria-label="关闭浏览器面板" onClick={quit}><Icon slot="ui.x"/></IconButton>
  </header>
  <div className="browser-tabs" aria-label="标签页">{pages.map(p=><div key={p.id} className={`browser-tab${p.id===id?' on':''}`}>
   <Button disabled={!taken} aria-current={p.id===id||undefined} title={p.url} onClick={()=>send({type:'browser-activate',id:p.id})}>{p.title||(p.url==='about:blank'?'新标签页':p.url)}</Button>
   <IconButton disabled={!taken} aria-label={p.id===id?'关闭当前标签页':`关闭 ${p.title||p.url}`} onClick={()=>send({type:'browser-human-close',id:p.id})}><Icon slot="ui.x" size={14}/></IconButton>
  </div>)}</div>
  {error&&<Button className="browser-error" onClick={()=>useOverlayStore.setState({browserError:undefined})}>{error}</Button>}
  <div className={`browser-stage${wide?' wide':''}`}>
   {frame&&id?<img className="browser-frame" alt="浏览器实时画面" draggable={false} src={`data:image/jpeg;base64,${frame}`}
    onPointerDown={e=>pointer(e,'mouseDown')} onPointerMove={e=>pointer(e,'mouseMove')} onPointerUp={e=>pointer(e,'mouseUp')} onPointerCancel={e=>pointer(e,'cancel')}
    onContextMenu={e=>{e.preventDefault();if(taken)setMenu(true)}} onDoubleClick={()=>zoom(v=>!v)}
    onWheel={e=>{if(taken)send({type:'browser-input',id,kind:'wheel',dx:e.deltaX/600,dy:e.deltaY/600})}}/>:
    <span className="browser-empty">{!id&&taken?<Button onClick={add}>新建空白页</Button>:<Icon slot="ui.globe" size={28}/>}</span>}
  </div>
  {taken&&id&&<><BrowserUpload key={id} id={id}/><Input key={'keyboard'+id} ref={keyboard} className="browser-keyboard-proxy" aria-label="网页键盘输入" autoComplete="off" autoCapitalize="none" spellCheck={false}
    onCompositionStart={()=>{composition.current=true}} onCompositionEnd={e=>{composition.current=false;text(e.data);e.currentTarget.value=''}}
    onInput={e=>{if(!composition.current){text(e.currentTarget.value);e.currentTarget.value=''}}} onKeyDown={key}
    onPaste={e=>{e.preventDefault();text(e.clipboardData.getData('text/plain'))}}/>
   <Popover anchorRef={anchor} label="网页操作" open={menu} onClose={()=>setMenu(false)} className="browser-menu">
    <Button onClick={()=>{send({type:'browser-input',id,kind:'selectAll'});setMenu(false)}}>全选</Button>
    <Button onClick={()=>{copy();setMenu(false)}}>复制</Button>
    <Button onClick={async()=>{setMenu(false);try{text(await navigator.clipboard.readText())}catch{useOverlayStore.setState({browserError:'请允许访问剪贴板'})}}}>粘贴</Button>
    <Button onClick={()=>{zoom(v=>!v);setMenu(false)}}>{wide?'还原':'放大'}</Button>
   </Popover></>}
 </ModalSheet>;
}
