// Shared host browser preview: low-frame live view, explicit takeover before any input.
import {useEffect, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent, type WheelEvent} from "react";
import {send} from "../../store/runtime";
import {useAuthStore, useOverlayStore} from "../../store/stores";
import {Icon} from "../common/Icon";
import {IconButton} from "../../components/common/IconButton";
import {ModalSheet} from "../overlays/ModalSheet";
import "./browser.css";

export function BrowserPanel({close, closing}: {close: () => void; closing?: boolean}) {
	const pages = useOverlayStore(s => s.browserPages);
	const activeId = useOverlayStore(s => s.browserActiveId);
	const controller = useOverlayStore(s => s.browserController);
	const frame = useOverlayStore(s => s.browserFrame);
	const error = useOverlayStore(s => s.browserError);
	const online = useAuthStore(s => s.connection === "online");
	const [wide, setWide] = useState(false);
	const [address, setAddress] = useState("");
	const keyboard = useRef<HTMLInputElement>(null);
	const lastWheel = useRef(0);
	const taken = controller !== "ai";

	useEffect(() => {
		send({type: "browsers"});
		send({type: "browser-subscribe"});
		return () => { send({type: "browser-unsubscribe"}); };
	}, []);

	useEffect(() => {
		if (!taken) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.target === keyboard.current || event.isComposing) return;
			if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "c") { event.preventDefault(); copySelection(); return; }
			event.preventDefault();
			send({type: "browser-input", kind: "key", key: event.key});
		};
		window.addEventListener("keydown", onKeyDown, true);
		return () => window.removeEventListener("keydown", onKeyDown, true);
	}, [taken]);

	const copySelection = () => {
		send({type: "browser-input", kind: "key", key: "c"});
		send({type: "browser-human-copy", id: active?.id});
	};
	const point = (event: PointerEvent<HTMLImageElement>) => {
		const rect = event.currentTarget.getBoundingClientRect();
		return {x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height};
	};

	const mouse = (event: PointerEvent<HTMLImageElement>, kind: "mouseDown" | "mouseUp" | "mouseMove") => {
		if (!taken || !online) return;
		const {x, y} = point(event);
		send({type: "browser-input", kind, x, y, button: event.button === 2 ? "right" : "left"});
	};
	const onTap = (event: PointerEvent<HTMLImageElement>) => {
		mouse(event, "mouseDown");
		keyboard.current?.focus({preventScroll: true});
	};
	const onKeyInput = (event: FormEvent<HTMLInputElement>) => {
		const value = event.currentTarget.value;
		if (value) send({type: "browser-input", kind: "text", text: value});
		event.currentTarget.value = "";
	};
	const onWheel = (event: WheelEvent<HTMLImageElement>) => {
		if (!taken || !online) return;
		const now = Date.now();
		if (now - lastWheel.current < 120) return;
		lastWheel.current = now;
		send({type: "browser-input", kind: "wheel", dy: Math.sign(event.deltaY), dx: Math.sign(event.deltaX)});
	};
	const onKeyProxy = (event: ReactKeyboardEvent<HTMLInputElement>) => {
		if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "c") { event.preventDefault(); copySelection(); return; }
		if (event.nativeEvent.isComposing || event.key === "Unidentified") return;
		if (event.key === "Enter" || event.key === "Backspace" || event.key === "Tab" || event.key.startsWith("Arrow")) {
			event.preventDefault();
			send({type: "browser-input", kind: "key", key: event.key});
		}
	};
	const active = pages.find(p => p.id === activeId) ?? pages[0];
	useEffect(() => { setAddress(active?.url ?? ""); }, [active?.id, active?.url]);
	const navigate = (event: FormEvent) => {
		event.preventDefault();
		if (taken && online && address.trim()) send({type: "browser-human-navigate", id: active?.id, url: address.trim()});
	};

	return <ModalSheet portal open closing={closing} onClose={close} id="browser-modal" overlayClassName={`term-overlay browser-overlay${taken ? " browser-takeover" : ""}`} label="浏览器">
		<header className="modal-header">
			<Icon slot="ui.globe" size={18}/><span className={`browser-owner${taken ? " human" : ""}`} role="status" aria-label={taken ? "你接管中" : "AI 操作中"} title={taken ? "你接管中" : "AI 操作中"}/><span className="spacer"/>
			{taken ? <><button className="ui-btn" type="button" aria-label="后退" title="后退" onClick={() => send({type: "browser-human-history", direction: "back", id: active?.id})}>‹</button><button className="ui-btn" type="button" aria-label="前进" title="前进" onClick={() => send({type: "browser-human-history", direction: "forward", id: active?.id})}>›</button><button className="ui-btn" type="button" aria-label="刷新" title="刷新" onClick={() => send({type: "browser-human-reload", id: active?.id})}>↻</button><button className="ui-btn" type="button" aria-label="新建标签页" title="新建标签页" onClick={() => send({type: "browser-human-open", url: "about:blank"})}>＋</button>{active ? <IconButton aria-label="关闭当前标签页" title="关闭当前标签页" onClick={() => send({type: "browser-human-close", id: active.id })}><Icon slot="ui.x"/></IconButton> : null}</> : null}
			{taken ? <button className="ui-btn" type="button" onClick={() => send({type: "browser-release"})}>交还</button> : <button className="ui-btn" type="button" disabled={!online} onClick={() => send({type: "browser-takeover"})}>接管</button>}
			<IconButton aria-label="关闭浏览器面板" title="关闭" onClick={close}><Icon slot="ui.x"/></IconButton>
		</header>
		{taken && <form className="browser-address" onSubmit={navigate}><input className="ui-input" aria-label="当前标签网址" value={address} onChange={event => setAddress(event.target.value)} inputMode="url" autoCapitalize="none"/><button className="ui-btn primary" type="submit">打开</button></form>}
		{pages.length > 1 && <div className="browser-tabs" aria-label={taken ? "标签页" : "标签页（由 AI 切换）"}>{pages.map(p => {
			const tab = <>{p.favicon ? <img className="browser-tab-icon" src={p.favicon} alt="" onError={e => { e.currentTarget.style.display = "none"; }}/> : <Icon slot="ui.globe" size={14}/>} {p.title || p.url}</>;
			return taken ? <button key={p.id} type="button" className={`browser-tab${p.id === active?.id ? " on" : ""}`} aria-current={p.id === active?.id || undefined} title={p.url} onClick={() => send({type: "browser-activate", id: p.id})}>{tab}</button> : <span key={p.id} aria-current={p.id === active?.id || undefined} className={`browser-tab${p.id === active?.id ? " on" : ""}`} title={p.url}>{tab}</span>;
		})}</div>}
		{active?.url && <div className="browser-url" title={active.url}>{active.url}</div>}
		{error && <p className="browser-error" role="alert">{error}</p>}
		<div className={`browser-stage${wide ? " wide" : ""}${taken ? " controlled" : ""}`}>
			{frame ? <img className="browser-frame" src={`data:image/jpeg;base64,${frame}`} alt="浏览器实时画面" onPointerDown={onTap} onPointerUp={event => mouse(event, "mouseUp")} onPointerMove={event => { if (event.buttons) mouse(event, "mouseMove"); }} onWheel={onWheel} onDoubleClick={() => setWide(v => !v)} draggable={false}/> : <span className="browser-empty" role="status" aria-label={online ? "等待画面" : "连接中断"}><Icon slot="ui.globe" size={28}/></span>}
		</div>
		{taken && <input ref={keyboard} className="browser-keyboard-proxy" aria-label="网页键盘输入" onInput={onKeyInput} onKeyDown={onKeyProxy} autoComplete="off"/>}
	</ModalSheet>;
}
