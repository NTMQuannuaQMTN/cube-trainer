/**
 * Small greyscale image helpers for the notation scanner. Pure TypeScript
 * (no canvas), so every step can be tested without a browser.
 * Values are 0 (black) … 1 (white).
 */

export interface Gray {
  w: number;
  h: number;
  d: Float32Array;
}

export const gray = (w: number, h: number, fill = 1): Gray => ({ w, h, d: new Float32Array(w * h).fill(fill) });

/** RGBA bytes (as from canvas getImageData) to luminance. */
export function fromRGBA(data: Uint8ClampedArray | Uint8Array, w: number, h: number): Gray {
  const g = gray(w, h);
  for (let i = 0, p = 0; i < g.d.length; i++, p += 4) {
    const a = data[p + 3]! / 255;
    // Transparent pixels count as white paper.
    const y = (0.2126 * data[p]! + 0.7152 * data[p + 1]! + 0.0722 * data[p + 2]!) / 255;
    g.d[i] = y * a + (1 - a);
  }
  return g;
}

/** Bilinear resample to a new size. */
export function resize(src: Gray, w: number, h: number): Gray {
  const out = gray(w, h);
  const sx = src.w / w;
  const sy = src.h / h;
  for (let y = 0; y < h; y++) {
    const fy = Math.min(src.h - 1, Math.max(0, (y + 0.5) * sy - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(src.h - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(src.w - 1, Math.max(0, (x + 0.5) * sx - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(src.w - 1, x0 + 1);
      const tx = fx - x0;
      const a = src.d[y0 * src.w + x0]! * (1 - tx) + src.d[y0 * src.w + x1]! * tx;
      const b = src.d[y1 * src.w + x0]! * (1 - tx) + src.d[y1 * src.w + x1]! * tx;
      out.d[y * w + x] = a * (1 - ty) + b * ty;
    }
  }
  return out;
}

/** Area-average downsample (used when shrinking by more than 2×, where bilinear would alias). */
export function shrink(src: Gray, w: number, h: number): Gray {
  const out = gray(w, h, 0);
  const cnt = new Float32Array(w * h);
  for (let y = 0; y < src.h; y++) {
    const ty = Math.min(h - 1, Math.floor((y * h) / src.h));
    for (let x = 0; x < src.w; x++) {
      const k = ty * w + Math.min(w - 1, Math.floor((x * w) / src.w));
      out.d[k]! += src.d[y * src.w + x]!;
      cnt[k]!++;
    }
  }
  for (let k = 0; k < out.d.length; k++) out.d[k] = cnt[k] ? out.d[k]! / cnt[k]! : 1;
  return out;
}

export function scale(src: Gray, f: number): Gray {
  const w = Math.max(1, Math.round(src.w * f));
  const h = Math.max(1, Math.round(src.h * f));
  return f < 0.5 ? shrink(src, w, h) : resize(src, w, h);
}

/** Rotate by `deg` degrees (counter-clockwise on screen) about the centre, filling with `fill`. */
export function rotate(src: Gray, deg: number, fill: number): Gray {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  const out = gray(src.w, src.h, fill);
  const cx = src.w / 2;
  const cy = src.h / 2;
  for (let y = 0; y < src.h; y++) {
    for (let x = 0; x < src.w; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const sx = c * dx - s * dy + cx;
      const sy = s * dx + c * dy + cy;
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      if (x0 < 0 || y0 < 0 || x0 + 1 >= src.w || y0 + 1 >= src.h) continue;
      const tx = sx - x0;
      const ty = sy - y0;
      const i = y0 * src.w + x0;
      const a = src.d[i]! * (1 - tx) + src.d[i + 1]! * tx;
      const b = src.d[i + src.w]! * (1 - tx) + src.d[i + src.w + 1]! * tx;
      out.d[y * src.w + x] = a * (1 - ty) + b * ty;
    }
  }
  return out;
}

/** 3×3 box blur (light smoothing against pixel noise). */
export function blur3(src: Gray): Gray {
  const out = gray(src.w, src.h);
  const { w, h, d } = src;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0;
      let n = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          s += d[yy * w + xx]!;
          n++;
        }
      }
      out.d[y * w + x] = s / n;
    }
  }
  return out;
}

/** Otsu's threshold over a 256-bin histogram. */
export function otsu(src: Gray): number {
  const hist = new Float64Array(256);
  for (const v of src.d) hist[Math.max(0, Math.min(255, Math.round(v * 255)))]!++;
  const total = src.d.length;
  let sumAll = 0;
  for (let i = 0; i < 256; i++) sumAll += i * hist[i]!;
  let wB = 0;
  let sumB = 0;
  let best = 0;
  let bestT = 127;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]!;
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t]!;
    const mB = sumB / wB;
    const mF = (sumAll - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) {
      best = between;
      bestT = t;
    }
  }
  return (bestT + 0.5) / 255;
}

/** Noise estimate: median absolute difference between a pixel and the mean of its 4 neighbours. */
export function noiseLevel(src: Gray): number {
  const { w, h, d } = src;
  const vals: number[] = [];
  const step = Math.max(1, Math.floor((w * h) / 40000));
  for (let i = w + 1; i < w * h - w - 1; i += step) {
    const x = i % w;
    if (x === 0 || x === w - 1) continue;
    vals.push(Math.abs(d[i]! - (d[i - 1]! + d[i + 1]! + d[i - w]! + d[i + w]!) / 4));
  }
  vals.sort((a, b) => a - b);
  return vals.length ? vals[Math.floor(vals.length / 2)]! : 0;
}

export function invert(src: Gray): Gray {
  const out = gray(src.w, src.h);
  for (let i = 0; i < src.d.length; i++) out.d[i] = 1 - src.d[i]!;
  return out;
}

/** Ink mask: 1 where the pixel is darker than `t`. */
export function binarize(src: Gray, t: number): Uint8Array {
  const out = new Uint8Array(src.d.length);
  for (let i = 0; i < src.d.length; i++) out[i] = src.d[i]! < t ? 1 : 0;
  return out;
}

export interface Component {
  x0: number;
  y0: number;
  x1: number; // inclusive
  y1: number; // inclusive
  area: number;
  /** Pixel indices (into the image) of this component. */
  pixels: number[];
}

/** 8-connected components of an ink mask. */
export function components(mask: Uint8Array, w: number, h: number): Component[] {
  const label = new Int32Array(w * h).fill(-1);
  const out: Component[] = [];
  const stack: number[] = [];
  for (let start = 0; start < w * h; start++) {
    if (!mask[start] || label[start] !== -1) continue;
    const id = out.length;
    const c: Component = { x0: w, y0: h, x1: -1, y1: -1, area: 0, pixels: [] };
    label[start] = id;
    stack.push(start);
    while (stack.length) {
      const p = stack.pop()!;
      const x = p % w;
      const y = (p - x) / w;
      c.pixels.push(p);
      c.area++;
      if (x < c.x0) c.x0 = x;
      if (x > c.x1) c.x1 = x;
      if (y < c.y0) c.y0 = y;
      if (y > c.y1) c.y1 = y;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const q = yy * w + xx;
          if (mask[q] && label[q] === -1) {
            label[q] = id;
            stack.push(q);
          }
        }
      }
    }
    out.push(c);
  }
  return out;
}
