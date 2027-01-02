// 默认皮肤的思考强度色谱：暗/浅两套 LOW→MAX 语义色与连续插值，Canvas 与 CSS 变量共用同一结果。
export type RgbColor = { r: number; g: number; b: number; solid: string };

export const PAL_DARK: readonly [number, number, number][] = [
  [56, 189, 248],   // LOW  #38bdf8
  [76, 140, 255],   // MED  #4c8cff
  [129, 140, 248],  // HIGH #818cf8
  [192, 132, 252],  // XH   #c084fc
  [251, 113, 133],  // MAX  #fb7185
];
export const PAL_LIGHT: readonly [number, number, number][] = [
  [2, 132, 199],    // LOW  #0284c7
  [37, 99, 235],    // MED  #2563eb
  [79, 70, 229],    // HIGH #4f46e5
  [147, 51, 234],   // XH   #9333ea
  [225, 29, 72],    // MAX  #e11d48
];

export function paletteRgb(position: number, mode: "dark" | "light"): RgbColor {
  const palette = mode === "light" ? PAL_LIGHT : PAL_DARK;
  const clamped = Math.max(0, Math.min(4, position));
  const lo = Math.floor(clamped);
  const hi = Math.min(4, lo + 1);
  const mix = clamped - lo;
  const r = Math.round(palette[lo]![0] + (palette[hi]![0] - palette[lo]![0]) * mix);
  const g = Math.round(palette[lo]![1] + (palette[hi]![1] - palette[lo]![1]) * mix);
  const b = Math.round(palette[lo]![2] + (palette[hi]![2] - palette[lo]![2]) * mix);
  return { r, g, b, solid: `rgb(${r}, ${g}, ${b})` };
}

export function paletteSolid(position: number, mode: "dark" | "light"): string {
  return paletteRgb(position, mode).solid;
}

export function parseColor(value: string): [number, number, number] | null {
  const text = value.trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text);
  if (hex) {
    const raw = hex[1]!;
    const full = raw.length === 3 ? raw.split("").map(char => char + char).join("") : raw;
    const num = parseInt(full, 16);
    return [num >> 16 & 255, num >> 8 & 255, num & 255];
  }
  const rgb = /^rgba?\((\d+)[,\s]+(\d+)[,\s]+(\d+)/.exec(text);
  return rgb ? [Number(rgb[1]!), Number(rgb[2]!), Number(rgb[3]!)] : null;
}

/** Linear RGB mix between two level colours; unparseable colours stay at the near stop. */
export function mixColors(near: string, far: string, at: number): string {
  const a = parseColor(near), b = parseColor(far);
  if (!a || !b) return near;
  const mixed = a.map((value, index) => Math.round(value + (b[index]! - value) * at));
  return `rgb(${mixed[0]} ${mixed[1]} ${mixed[2]})`;
}

export function colorRgb(value: string, fallback = 148): RgbColor {
  const parsed = parseColor(value);
  return parsed
    ? { r: parsed[0], g: parsed[1], b: parsed[2], solid: `rgb(${parsed[0]}, ${parsed[1]}, ${parsed[2]})` }
    : { r: fallback, g: fallback + 15, b: fallback + 36, solid: `rgb(${fallback}, ${fallback + 15}, ${fallback + 36})` };
}
