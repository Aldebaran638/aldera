// Aldera's final mark: a solid inverted A and a high crescent infinity loop, drawn on canvas at device pixel ratio.
// Four states share one base colour; activity is shown only by the same blue-cyan flow: loading runs a comet
// around the infinity centreline, thinking sweeps across the loop, tool pushes up through the V.
import {useEffect,useRef} from "react";
import {useTheme} from "../../theme/themeEngine";
import type {MotionState} from "../../theme/themeTypes";

export type AlderaPalette = {iconBg: string; base: string; accent: string; spark: string; ghost?: string};
export type AlderaMarkProps = {state?: MotionState; size?: number; speed?: number; showPlate?: boolean; still?: boolean; palette?: AlderaPalette; className?: string};

// deep-dark / deep-light presets (issue #23); the static SVG ships the obsidian preset.
const dark: AlderaPalette = {iconBg: "#10182b", base: "#e4ecff", accent: "#4c78ff", spark: "#06b6d4"};
const light: AlderaPalette = {iconBg: "#e8eefc", base: "#1e3a8a", accent: "#3b82f6", spark: "#38bdf8"};
const DAMPING = 8.5;

const D_HORN = "M 18.5 20.4 C 14.8 22.8 13.6 26.2 14.0 29.2 C 14.7 26.5 16.4 24.4 19.9 23.0 Z";
const D_HORN_R = "M 81.5 20.4 C 85.2 22.8 86.4 26.2 86.0 29.2 C 85.3 26.5 83.6 24.4 80.1 23.0 Z";
const D_ARCH_L = "M 27.6 15.8 C 35.0 16.2 43.2 20.0 50.0 27.2 L 50.0 38.2 C 42.4 28.6 35.8 23.8 30.2 22.4 Z";
const D_ARCH_R = "M 72.4 15.8 C 65.0 16.2 56.8 20.0 50.0 27.2 L 50.0 38.2 C 57.6 28.6 64.2 23.8 69.8 22.4 Z";
const D_CRES_L = "M 10.0 23.4 C 5.0 31.6 6.4 44.2 17.5 49.4 C 28.6 54.4 41.6 47.4 50.0 38.0 L 50.0 27.0 C 41.0 37.6 29.0 44.6 19.2 40.4 C 10.8 36.8 8.2 30.0 10.0 23.4 Z";
const D_CRES_R = "M 90.0 23.4 C 95.0 31.6 93.6 44.2 82.5 49.4 C 71.4 54.4 58.4 47.4 50.0 38.0 L 50.0 27.0 C 59.0 37.6 71.0 44.6 80.8 40.4 C 89.2 36.8 91.8 30.0 90.0 23.4 Z";
const D_V = "M 11.5 9.0 L 23.4 9.0 L 50.0 65.5 L 76.6 9.0 L 88.5 9.0 L 50.0 91.0 Z";
const STATES: MotionState[] = ["space", "loading", "thinking", "tool"];

/** Infinity centreline the loading comet travels: a figure-eight with its crossing at (50, 32.5). */
function loopPoint(t: number): [number, number] {
  return [50 + 39 * Math.cos(t), 32.5 + 14.5 * Math.sin(2 * t)];
}

/** Horizontal blue-cyan wave sweeping right-to-left; fully outside the loop path at both ends of its cycle. */
function infSweep(ctx: CanvasRenderingContext2D, p: AlderaPalette, time: number) {
  const gx = 128 - ((time * 0.56) % 1) * 156;
  const g = ctx.createLinearGradient(gx - 30, 0, gx + 30, 0);
  g.addColorStop(0, p.base);
  g.addColorStop(0.28, p.accent);
  g.addColorStop(0.5, p.spark);
  g.addColorStop(0.72, p.accent);
  g.addColorStop(1, p.base);
  return g;
}

/** Vertical wave pushing bottom-to-top inside the V; fully outside the V path at both ends of its cycle. */
function vSweep(ctx: CanvasRenderingContext2D, p: AlderaPalette, time: number) {
  const gy = 124 - ((time * 0.6) % 1) * 148;
  const g = ctx.createLinearGradient(0, gy - 30, 0, gy + 30);
  g.addColorStop(0, p.base);
  g.addColorStop(0.28, p.accent);
  g.addColorStop(0.5, p.spark);
  g.addColorStop(0.72, p.accent);
  g.addColorStop(1, p.base);
  return g;
}

/** Tapered comet segment travelling the loop centreline; soft alpha envelope along its tail. */
function drawComet(ctx: CanvasRenderingContext2D, p: AlderaPalette, time: number, alpha: number) {
  if (alpha <= 0.002) return;
  const head = ((time * 0.68) % 1) * Math.PI * 2;
  const steps = 28;
  ctx.save();
  ctx.lineCap = "round";
  for (let i = 0; i < steps; i++) {
    const f1 = (i + 1) / steps;
    const [x0, y0] = loopPoint(head - 2.1 * (i / steps));
    const [x1, y1] = loopPoint(head - 2.1 * (1 - f1));
    const env = Math.sin(f1 * Math.PI) * (0.55 + 0.45 * f1);
    ctx.globalAlpha = alpha * Math.max(0, Math.min(1, env));
    ctx.strokeStyle = f1 > 0.45 && f1 < 0.85 ? p.spark : p.accent;
    ctx.lineWidth = 10.5 + Math.sin(f1 * Math.PI) * 3.5;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
  }
  ctx.restore();
}

/** Paint one infinity region: flat base, thinking sweep, then the loading comet on top (no darkening anywhere). */
function paintInfRegion(ctx: CanvasRenderingContext2D, clip: Path2D, p: AlderaPalette, wLoad: number, wThink: number, time: number) {
  ctx.save();
  ctx.clip(clip);
  ctx.globalAlpha = 1;
  ctx.fillStyle = p.base;
  ctx.fillRect(0, 0, 100, 100);
  if (wThink > 0.002) {
    ctx.globalAlpha = wThink;
    ctx.fillStyle = infSweep(ctx, p, time);
    ctx.fillRect(0, 0, 100, 100);
  }
  ctx.restore();
  if (wLoad > 0.002) {
    ctx.save();
    ctx.clip(clip);
    drawComet(ctx, p, time, wLoad);
    ctx.restore();
  }
}

/** The final Aldera mark. State blends by exponential damping without resetting the shared phase; reduced motion renders the target state statically. */
export function AlderaMark({state = "space", size = 24, speed = 1, showPlate = true, still = false, palette, className}: AlderaMarkProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const mode = useTheme(value => value.mode);
  const active = useTheme(value => value.active);
  const weights = useRef<Record<MotionState, number>>({space: state === "space" ? 1 : 0, loading: state === "loading" ? 1 : 0, thinking: state === "thinking" ? 1 : 0, tool: state === "tool" ? 1 : 0});
  const live = useRef({state, speed, showPlate, palette});
  live.current = {state, speed, showPlate, palette};
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const ctx = element.getContext("2d");
    if (!ctx) return;
    const colors = palette ?? (active.tokens?.[mode] ? {
      iconBg: active.tokens[mode]["--aldera-icon-bg"] ?? (mode === "light" ? light.iconBg : dark.iconBg),
      base: active.tokens[mode]["--aldera-base"] ?? (mode === "light" ? light.base : dark.base),
      accent: active.tokens[mode]["--accent"] ?? (mode === "light" ? light.accent : dark.accent),
      spark: active.tokens[mode]["--pi-spark"] ?? (mode === "light" ? light.spark : dark.spark),
    } : mode === "light" ? light : dark);
    const dpr = Math.max(1, Math.min(window.devicePixelRatio || 1, 3));
    const px = Math.max(1, Math.round(size * dpr));
    element.width = px;
    element.height = px;
    const pHornL = new Path2D(D_HORN), pHornR = new Path2D(D_HORN_R);
    const pCresL = new Path2D(D_CRES_L), pCresR = new Path2D(D_CRES_R);
    const pInf = new Path2D();
    pInf.addPath(new Path2D(D_ARCH_L));
    pInf.addPath(new Path2D(D_ARCH_R));
    pInf.addPath(pCresL);
    pInf.addPath(pCresR);
    const pV = new Path2D(D_V);
    const reduced = still || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let frame = 0;
    let last = performance.now();
    let sim = 0;
    const draw = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const cur = live.current;
      const cp = cur.palette ?? colors;
      const w = weights.current;
      if (!reduced) {
        sim += dt * cur.speed;
        const k = 1 - Math.exp(-DAMPING * dt);
        for (const name of STATES) w[name] += ((name === cur.state ? 1 : 0) - w[name]) * k;
      } else {
        for (const name of STATES) w[name] = name === cur.state ? 1 : 0;
      }
      ctx.save();
      ctx.clearRect(0, 0, px, px);
      ctx.scale(px / 100, px / 100);
      if (cur.showPlate) {
        ctx.fillStyle = cp.iconBg;
        ctx.beginPath();
        ctx.roundRect(0, 0, 100, 100, 22);
        ctx.fill();
      }
      paintInfRegion(ctx, pHornL, cp, w.loading, w.thinking, sim);
      paintInfRegion(ctx, pHornR, cp, w.loading, w.thinking, sim);
      ctx.save();
      ctx.clip(pV);
      ctx.globalAlpha = 1;
      ctx.fillStyle = cp.base;
      ctx.fillRect(0, 0, 100, 100);
      if (w.tool > 0.002) {
        ctx.globalAlpha = w.tool;
        ctx.fillStyle = vSweep(ctx, cp, sim);
        ctx.fillRect(0, 0, 100, 100);
      }
      ctx.restore();
      ctx.save();
      ctx.strokeStyle = cp.iconBg;
      ctx.lineWidth = 2.6;
      ctx.lineJoin = "round";
      ctx.stroke(pCresL);
      ctx.stroke(pCresR);
      ctx.restore();
      paintInfRegion(ctx, pInf, cp, w.loading, w.thinking, sim);
      ctx.restore();
      if (!reduced) frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [active, mode, size, still]);
  return <canvas ref={canvas} className={className} width={size} height={size} style={{width: size, height: size, display: "block"}} role="img" aria-label="Aldera"/>;
}
