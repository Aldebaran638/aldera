// 统一返回总管：LIFO 浮层栈、单一 Escape 监听、单哨兵 history 记录与 Android 返回入口。
// 业务只通过 useBackLayer 注册浮层；路由回退由 runtime 注入，根页退出交还系统。

export type BackResult = "consumed" | "route" | "exit";

interface BackLayer {
  seq: number;
  close: () => void;
  canDismiss: () => boolean;
  element: () => HTMLElement | null;
}

interface BackHistoryState {
  __piBackSentinel?: boolean;
  __piRouteIndex?: number;
}

declare global {
  interface Window {
    __piHandleBack?: () => BackResult;
    __piBackStackReady?: boolean;
  }
}

const layers: BackLayer[] = [];
let serial = 0;
let sentinel = false;
let suppressPop = 0;
let cleanupTimer: ReturnType<typeof setTimeout> | undefined;
let backInFlight = false;
let routeBack: (() => BackResult) | undefined;

/** Runtime provides the route-level fallback for window.__piHandleBack. */
export function setBackRouteHandler(handler: () => BackResult) {
  routeBack = handler;
}

/** Register one overlay layer; returns the idempotent unregister function. */
export function pushBackLayer(input: {close: () => void; canDismiss?: () => boolean; element?: () => HTMLElement | null}) {
  const layer: BackLayer = {
    seq: ++serial,
    close: input.close,
    canDismiss: input.canDismiss ?? (() => true),
    element: input.element ?? (() => null),
  };
  layers.push(layer);
  if (layers.length === 1) pushSentinel();
  return () => removeLayer(layer);
}

/** Route navigation clears every layer and reports whether the current entry is the disposable sentinel. */
export function resetBackLayers(): boolean {
  const old = layers.splice(0);
  const hadSentinel = sentinel || cleanupTimer !== undefined;
  sentinel = false;
  if (cleanupTimer !== undefined) { clearTimeout(cleanupTimer); cleanupTimer = undefined; }
  for (const layer of old.reverse()) {
    if (layer.canDismiss()) layer.close();
  }
  return hadSentinel;
}

/** Navigation cancels a scheduled sentinel cleanup and reuses its history entry in place. */
export function takeSentinelReuse(): boolean {
  if (cleanupTimer === undefined) return false;
  clearTimeout(cleanupTimer);
  cleanupTimer = undefined;
  sentinel = false;
  return true;
}

/** True while the cleanup history.back() is in flight, so routing can defer its own push. */
export function isSentinelPopInFlight(): boolean {
  return backInFlight;
}

/** Called by the runtime's popstate handler before route parsing; true means the pop was ours. */
export function consumePopState(): boolean {
  if (suppressPop > 0) { suppressPop -= 1; backInFlight = false; return true; }
  if (!layers.length) return false;
  // Browser back consumed the sentinel: only the top layer closes, the route stays put.
  sentinel = false;
  const closed = dismissTop();
  if (layers.length) pushSentinel();
  else if (!closed && !layers.length) return true;
  return true;
}

/** Shared entry for Android back, browser Escape and tests. */
export function handleBack(): BackResult {
  if (layers.length) {
    dismissTop();
    return "consumed";
  }
  return routeBack?.() ?? "exit";
}

/** Number of registered layers (tests and diagnostics). */
export function backStackSize() {
  return layers.length;
}

function sentinelState(): BackHistoryState | null {
  const value: unknown = typeof history !== "undefined" ? history.state : null;
  return value && typeof value === "object" ? value as BackHistoryState : null;
}

function pushSentinel() {
  if (sentinel || typeof window === "undefined") return;
  if (cleanupTimer !== undefined) {
    clearTimeout(cleanupTimer);
    cleanupTimer = undefined;
    sentinel = true;
    return;
  }
  const state = sentinelState();
  history.pushState({...state, __piBackSentinel: true}, "", location.href);
  sentinel = true;
}

function removeSentinel() {
  if (!sentinel) return;
  sentinel = false;
  if (!sentinelState()?.__piBackSentinel) return;
  // Delay one tick so an immediate navigate() can cancel and reuse the sentinel entry.
  cleanupTimer = setTimeout(() => {
    cleanupTimer = undefined;
    if (sentinel || !sentinelState()?.__piBackSentinel) return;
    backInFlight = true;
    suppressPop += 1;
    history.back();
  }, 0);
}

function removeLayer(layer: BackLayer) {
  const index = layers.indexOf(layer);
  if (index < 0) return;
  layers.splice(index, 1);
  if (!layers.length) removeSentinel();
}

function isAbove(a: BackLayer, b: BackLayer) {
  const ea = a.element();
  const eb = b.element();
  if (ea && eb) {
    if (eb.contains(ea)) return true;
    if (ea.contains(eb)) return false;
  }
  return a.seq > b.seq;
}

function topLayer() {
  if (!layers.length) return undefined;
  let best = 0;
  for (let i = 1; i < layers.length; i += 1) {
    if (isAbove(layers[i]!, layers[best]!)) best = i;
  }
  return layers[best];
}

function dismissTop(): boolean {
  const layer = topLayer();
  if (!layer) return false;
  if (!layer.canDismiss()) return false;
  const index = layers.indexOf(layer);
  if (index >= 0) layers.splice(index, 1);
  layer.close();
  if (!layers.length) removeSentinel();
  return true;
}

function onEscape(event: KeyboardEvent) {
  if (event.key !== "Escape" || event.defaultPrevented) return;
  if (!layers.length) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  dismissTop();
}

if (typeof window !== "undefined" && !window.__piBackStackReady) {
  window.__piBackStackReady = true;
  window.__piHandleBack = handleBack;
  document.addEventListener("keydown", onEscape, true);
}
