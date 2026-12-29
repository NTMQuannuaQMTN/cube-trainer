/**
 * Reading cube notation from an image, on the device, with no model and no
 * network: a classical pipeline tuned to one small alphabet.
 *
 *   1. Greyscale; flip light-on-dark (dark mode) to dark-on-light.
 *   2. Smooth if noisy; straighten small tilts (projection profile search).
 *   3. Rescale so letters are about CAP_TARGET px tall.
 *   4. Ink mask (Otsu), connected components, grouped into lines; each
 *      line's baseline is fitted, so letters are measured against it.
 *   5. Each glyph is compared with letter shapes rendered from a few common
 *      fonts (templates.ts): shape overlap times a position match (how high
 *      it starts and where it ends against the baseline, and how wide it
 *      is), which is what tells ' from 1, u from U, . from '.
 *   6. Gaps wider than the image's own word gap become spaces.
 *
 * Every character carries its match score (0–1: how closely the best shape
 * fitted; not a probability) and is marked unsure when the score is low or
 * another character came close. Unsure characters are never resolved here:
 * the text reader (scanText.ts) shows them for the person to decide.
 */
import { binarize, blur3, components, invert, noiseLevel, otsu, rotate, scale, type Component, type Gray } from "./image";
import { CLOSE_RATIO, type ReadChar, type ReadLine } from "../scanText";

/** Shape grid size. */
export const N = 16;
/** Letters are rescaled to about this cap height (px) before reading. */
const CAP_TARGET = 40;

/* Decision thresholds (tuned on tier B fixtures after they were frozen; see tests/scan). */
export const THRESHOLDS = {
  /** Below this best score a character is unsure. */
  minScore: 0.55,
  /** Unsure when the runner-up (another character) reaches this fraction of the best score. */
  closeRatio: CLOSE_RATIO,
  /** Alternatives listed: other characters within this fraction of the best score. */
  altRatio: 0.75,
  /** Gap ratio (to the word-gap threshold) inside which a space is unsure. */
  spaceBand: 0.2,
  /** A glyph this much wider than the letter it matched is unsure. */
  wideRatio: 1.3,
  /** An image where more than this share of marks match no letter well is not read at all. */
  rejectShare: 0.5,
};

/** What a glyph looks like, measured against its line (cap height = 1, baseline = 0). */
export interface GlyphFeatures {
  /** Top of the glyph above the baseline. */
  top: number;
  /** Bottom of the glyph above the baseline (negative for descenders). */
  bottom: number;
  /** Width over cap height. */
  width: number;
  /** N×N ink coverage, aspect kept, centred, lightly blurred. */
  shape: Float32Array;
  /** Sum of shape (for the overlap score). */
  mass: number;
  /** The same for the glyph's skeleton: the shape with stroke weight taken out (bold, thin, blurred). */
  line: Float32Array;
  lineMass: number;
}

export interface Template extends GlyphFeatures {
  ch: string;
  font: string;
}

/* ---------------- Features ---------------- */

/** Ink coverage of a set of pixels inside a box, as an N×N grid. */
export function shapeOf(pixels: readonly number[], imgW: number, box: { x0: number; y0: number; x1: number; y1: number }): { shape: Float32Array; mass: number } {
  const bw = box.x1 - box.x0 + 1;
  const bh = box.y1 - box.y0 + 1;
  const side = Math.max(bw, bh);
  const offX = (side - bw) / 2;
  const offY = (side - bh) / 2;
  const raw = new Float32Array(N * N);
  const cell = side / N;
  for (const p of pixels) {
    const x = (p % imgW) - box.x0 + offX;
    const y = Math.floor(p / imgW) - box.y0 + offY;
    const cx = Math.min(N - 1, Math.floor(x / cell));
    const cy = Math.min(N - 1, Math.floor(y / cell));
    raw[cy * N + cx]! += 1;
  }
  const norm = cell * cell;
  for (let i = 0; i < raw.length; i++) raw[i] = Math.min(1, raw[i]! / norm);
  // 3×3 blur so a one-cell shift doesn't count as a different shape.
  const shape = new Float32Array(N * N);
  let mass = 0;
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      let s = 0;
      let n = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= N || yy >= N) continue;
          const wgt = dx === 0 && dy === 0 ? 2 : 1;
          s += raw[yy * N + xx]! * wgt;
          n += wgt;
        }
      }
      shape[y * N + x] = s / n;
      mass += s / n;
    }
  }
  return { shape, mass };
}

/** One-pixel-wide centre lines of a glyph (Zhang–Suen thinning), as pixel indices in the same image. */
export function skeleton(pixels: readonly number[], imgW: number, box: { x0: number; y0: number; x1: number; y1: number }): number[] {
  const w = box.x1 - box.x0 + 3;
  const h = box.y1 - box.y0 + 3;
  const m = new Uint8Array(w * h);
  for (const p of pixels) m[((Math.floor(p / imgW) - box.y0 + 1) * w + (p % imgW) - box.x0 + 1)] = 1;
  const nb = (i: number) => [m[i - w]!, m[i - w + 1]!, m[i + 1]!, m[i + w + 1]!, m[i + w]!, m[i + w - 1]!, m[i - 1]!, m[i - w - 1]!];
  let changed = true;
  while (changed) {
    changed = false;
    for (const pass of [0, 1]) {
      const del: number[] = [];
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const i = y * w + x;
          if (!m[i]) continue;
          const [p2, p3, p4, p5, p6, p7, p8, p9] = nb(i) as [number, number, number, number, number, number, number, number];
          const b = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
          if (b < 2 || b > 6) continue;
          const seq = [p2, p3, p4, p5, p6, p7, p8, p9, p2];
          let a = 0;
          for (let k = 0; k < 8; k++) if (!seq[k] && seq[k + 1]) a++;
          if (a !== 1) continue;
          if (pass === 0 ? p2 * p4 * p6 || p4 * p6 * p8 : p2 * p4 * p8 || p2 * p6 * p8) continue;
          del.push(i);
        }
      }
      for (const i of del) m[i] = 0;
      if (del.length) changed = true;
    }
  }
  const out: number[] = [];
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) if (m[y * w + x]) out.push((y - 1 + box.y0) * imgW + (x - 1 + box.x0));
  return out;
}

/** Skeleton as an N×N grid: about 1 where a centre line crosses a cell, blurred like the coverage shape. */
function lineShapeOf(pixels: readonly number[], imgW: number, box: { x0: number; y0: number; x1: number; y1: number }): { shape: Float32Array; mass: number } {
  const bw = box.x1 - box.x0 + 1;
  const bh = box.y1 - box.y0 + 1;
  const side = Math.max(bw, bh);
  // Scale so a line through a cell counts about the same as a full cell of ink.
  const s = shapeOf(pixels, imgW, box);
  const k = side / N;
  let mass = 0;
  for (let i = 0; i < s.shape.length; i++) {
    s.shape[i] = Math.min(1, s.shape[i]! * k);
    mass += s.shape[i]!;
  }
  return { shape: s.shape, mass };
}

export function featuresOf(pixels: readonly number[], imgW: number, box: { x0: number; y0: number; x1: number; y1: number }, capH: number, baselineY: number): GlyphFeatures {
  const { shape, mass } = shapeOf(pixels, imgW, box);
  const line = lineShapeOf(skeleton(pixels, imgW, box), imgW, box);
  return {
    top: (baselineY - box.y0) / capH,
    bottom: (baselineY - (box.y1 + 1)) / capH,
    width: (box.x1 - box.x0 + 1) / capH,
    shape,
    mass,
    line: line.shape,
    lineMass: line.mass,
  };
}

/** Shape overlap (soft Dice, 0–1): ink coverage and skeleton, averaged. */
function overlap(a: GlyphFeatures, b: GlyphFeatures): number {
  let m = 0;
  let l = 0;
  for (let i = 0; i < a.shape.length; i++) {
    m += Math.min(a.shape[i]!, b.shape[i]!);
    l += Math.min(a.line[i]!, b.line[i]!);
  }
  const ink = (2 * m) / (a.mass + b.mass || 1);
  const line = (2 * l) / (a.lineMass + b.lineMass || 1);
  const shape = W_INK * ink + (1 - W_INK) * line;
  // A full stop or the dot of a colon is a few pixels: its shape says little, where it sits says most.
  const tiny = Math.max(a.top - a.bottom, a.width) < 0.3 && Math.max(b.top - b.bottom, b.width) < 0.3;
  return tiny ? 0.6 + 0.4 * shape : shape;
}
const W_INK = 0.5;
/** Touching letter+prime blobs are rarer than either alone: their matches are discounted by this factor. */
const COMBO_PRIOR = 0.95;

/** Position match (0–1): where the glyph starts and ends against the line, and its width. */
function placement(a: GlyphFeatures, t: GlyphFeatures): number {
  const dt = (a.top - t.top) / 0.16;
  const db = (a.bottom - t.bottom) / 0.16;
  const dw = Math.log((a.width + 0.05) / (t.width + 0.05)) / 0.45;
  return Math.exp(-0.5 * (dt * dt + db * db + dw * dw));
}

export interface Classified {
  ch: string;
  score: number;
  unsure: boolean;
  /** Which checks made it unsure: low (score), close (a runner-up), wide (wider than the letter), split, joined (letter and prime as one blob). */
  why: string[];
  alts: string[];
  /** Best score per character (for debugging and tests). */
  ranking: { ch: string; score: number }[];
}

export function classify(f: GlyphFeatures, templates: readonly Template[]): Classified {
  const best = new Map<string, { score: number; t: Template }>();
  for (const t of templates) {
    const s = overlap(f, t) * placement(f, t) * (t.ch.length > 1 ? COMBO_PRIOR : 1);
    if (s > (best.get(t.ch)?.score ?? -1)) best.set(t.ch, { score: s, t });
  }
  const ranking = [...best.entries()].map(([ch, v]) => ({ ch, score: v.score })).sort((a, b) => b.score - a.score);
  const top = ranking[0] ?? { ch: "?", score: 0 };
  const second = ranking[1]?.score ?? 0;
  const why: string[] = [];
  if (top.score < THRESHOLDS.minScore) why.push("low");
  if (second >= THRESHOLDS.closeRatio * top.score) why.push("close");
  if (top.ch.length > 1) why.push("joined");
  // Much wider than the letter it looks like: something may be stuck to it (a prime touching F).
  const tw = best.get(top.ch)?.t.width;
  if (tw !== undefined && f.width > THRESHOLDS.wideRatio * tw + 0.06) why.push("wide");
  const alts = ranking.slice(1).filter((r) => r.score >= THRESHOLDS.altRatio * top.score).slice(0, 3).map((r) => r.ch);
  return { ch: top.ch, score: top.score, unsure: why.length > 0, why, alts, ranking: ranking.slice(0, 8) };
}

/* ---------------- Page layout ---------------- */

interface Glyph {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  pixels: number[];
}

const merge = (a: Glyph, b: Glyph): Glyph => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1), pixels: a.pixels.concat(b.pixels) });
const hOf = (g: { y0: number; y1: number }) => g.y1 - g.y0 + 1;
const wOf = (g: { x0: number; x1: number }) => g.x1 - g.x0 + 1;

function percentile(v: number[], p: number): number {
  if (!v.length) return 0;
  const s = [...v].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))]!;
}

/** Cap height of the text: the typical height of the tallest common glyphs (capitals and digits dominate notation). */
export function estimateCapHeight(comps: readonly { y0: number; y1: number }[]): number {
  const hs = comps.map(hOf).filter((h) => h >= 3);
  if (!hs.length) return 0;
  const p75 = percentile(hs, 0.75);
  const tall = hs.filter((h) => h >= 0.85 * p75 && h <= 1.2 * p75);
  return percentile(tall.length ? tall : hs, 0.5);
}

/** Small tilts: the angle (degrees) at which ink rows line up best. */
export function estimateSkew(mask: Uint8Array, w: number): number {
  const pts: [number, number][] = [];
  const total = mask.reduce((a, v) => a + v, 0);
  const step = Math.max(1, Math.floor(total / 30000));
  let k = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i] && k++ % step === 0) pts.push([i % w, Math.floor(i / w)]);
  if (pts.length < 20) return 0;
  const score = (deg: number) => {
    const r = (deg * Math.PI) / 180;
    const s = Math.sin(r);
    const c = Math.cos(r);
    const bins = new Map<number, number>();
    for (const [x, y] of pts) {
      const b = Math.round(y * c - x * s);
      bins.set(b, (bins.get(b) ?? 0) + 1);
    }
    let e = 0;
    for (const v of bins.values()) e += v * v;
    return e;
  };
  let best = 0;
  let bestS = score(0);
  for (let d = -8; d <= 8; d += 0.5) {
    const s = score(d);
    if (s > bestS * 1.0001) {
      bestS = s;
      best = d;
    }
  }
  for (let d = best - 0.4; d <= best + 0.4; d += 0.1) {
    const s = score(d);
    if (s > bestS * 1.0001) {
      bestS = s;
      best = d;
    }
  }
  return Math.round(best * 10) / 10;
}

interface Line {
  glyphs: Glyph[];
  /** Baseline y at x: a + b·x. */
  a: number;
  b: number;
}

/** Glyphs at least x-height tall start and shape lines; smaller marks (' . , and the dots of :) join the line they sit in. */
const isTall = (g: { y0: number; y1: number }, capH: number) => hOf(g) >= 0.6 * capH;

/** Group glyphs into text lines (by vertical overlap), left to right, top to bottom. */
function groupLines(glyphs: Glyph[], capH: number): Line[] {
  const big = glyphs.filter((g) => isTall(g, capH)).sort((p, q) => p.x0 - q.x0);
  const small = glyphs.filter((g) => !isTall(g, capH));
  const lines: { glyphs: Glyph[]; top: number; bottom: number }[] = [];
  for (const g of big) {
    // Join the line this glyph overlaps most (at least half its height), else start one.
    let bestL: (typeof lines)[number] | null = null;
    let bestO = 0;
    for (const l of lines) {
      const o = Math.min(l.bottom, g.y1) - Math.max(l.top, g.y0) + 1;
      if (o >= 0.5 * hOf(g) && o > bestO) {
        bestO = o;
        bestL = l;
      }
    }
    if (bestL) {
      bestL.glyphs.push(g);
      // Follow a slight slope: the band is the last few glyphs' extent.
      const recent = bestL.glyphs.slice(-4);
      bestL.top = Math.min(...recent.map((x) => x.y0));
      bestL.bottom = Math.max(...recent.map((x) => x.y1));
    } else lines.push({ glyphs: [g], top: g.y0, bottom: g.y1 });
  }
  const out: Line[] = lines.map((l) => ({ glyphs: l.glyphs, ...fitBaseline(l.glyphs, capH) }));
  // Small marks go to the line they sit in.
  for (const g of small) {
    const cx = (g.x0 + g.x1) / 2;
    const cy = (g.y0 + g.y1) / 2;
    let bestL: Line | null = null;
    let bestD = Infinity;
    for (const l of out) {
      const base = l.a + l.b * cx;
      const top = base - 1.15 * capH;
      const d = cy < top ? top - cy : cy > base + 0.35 * capH ? cy - base - 0.35 * capH : 0;
      if (d < bestD) {
        bestD = d;
        bestL = l;
      }
    }
    if (bestL && bestD < 0.6 * capH) bestL.glyphs.push(g);
  }
  for (const l of out) l.glyphs.sort((p, q) => p.x0 - q.x0);
  return out.filter((l) => l.glyphs.length).sort((p, q) => p.a + p.b * p.glyphs[0]!.x0 - (q.a + q.b * q.glyphs[0]!.x0));
}

/** Baseline through the bottoms of glyphs sitting on it (descenders and brackets are left out by a robust refit). */
function fitBaseline(glyphs: Glyph[], capH: number): { a: number; b: number } {
  // Only glyphs at least x-height tall: primes (up to half a capital in some fonts) float above the baseline.
  let pts = glyphs.filter((g) => isTall(g, capH)).map((g) => ({ x: (g.x0 + g.x1) / 2, y: g.y1 + 1 }));
  if (!pts.length) pts = glyphs.map((g) => ({ x: (g.x0 + g.x1) / 2, y: g.y1 + 1 }));
  if (!pts.length) return { a: 0, b: 0 };
  // Start from the highest cluster of bottoms (most glyphs sit on the baseline; descenders go lower).
  const ys = pts.map((p) => p.y).sort((p, q) => p - q);
  const minY = ys[0]!;
  const near = ys.filter((y) => y <= minY + 0.15 * capH);
  let a = near.length >= Math.max(1, ys.length * 0.3) ? percentile(near, 0.5) : percentile(ys, 0.5);
  let b = 0;
  for (let it = 0; it < 3; it++) {
    const sel = pts.filter((p) => Math.abs(p.y - (a + b * p.x)) <= 0.12 * capH);
    if (sel.length < 2) break;
    const mx = sel.reduce((s, p) => s + p.x, 0) / sel.length;
    const my = sel.reduce((s, p) => s + p.y, 0) / sel.length;
    let sxx = 0;
    let sxy = 0;
    for (const p of sel) {
      sxx += (p.x - mx) ** 2;
      sxy += (p.x - mx) * (p.y - my);
    }
    b = sxx > 0 ? Math.max(-0.05, Math.min(0.05, sxy / sxx)) : 0;
    a = my - b * mx;
  }
  return { a, b };
}

/** Put fragments of one glyph back together (the two dots of :, a stroke broken by thresholding). */
function mergeFragments(line: Line, capH: number): Glyph[] {
  const gs = [...line.glyphs];
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < gs.length && !changed; i++) {
      for (let j = i + 1; j < gs.length && !changed; j++) {
        const p = gs[i]!;
        const q = gs[j]!;
        const ov = Math.min(p.x1, q.x1) - Math.max(p.x0, q.x0) + 1;
        const narrow = Math.min(wOf(p), wOf(q));
        if (ov < 0.6 * narrow) continue;
        const vgap = Math.max(p.y0, q.y0) - Math.min(p.y1, q.y1) - 1;
        // Two small marks stacked (the dots of a colon) belong together; anything else only if the
        // pieces practically touch (a stroke broken by thresholding). A prime floating above a wide
        // letter (y', L' in some fonts) stays a character of its own.
        const bothSmall = !isTall(p, capH) && !isTall(q, capH);
        if (vgap > (bothSmall ? 0.45 * capH : Math.max(1, 0.06 * capH))) continue;
        gs.splice(j, 1);
        gs[i] = merge(p, q);
        changed = true;
      }
    }
  }
  return gs.sort((p, q) => p.x0 - q.x0);
}

/* ---------------- Reading ---------------- */

export interface ReadGlyph {
  box: { x0: number; y0: number; x1: number; y1: number };
  result: Classified;
  features: GlyphFeatures;
}

export interface ImageReading {
  lines: ReadLine[];
  /** Per line, the glyphs read (for showing where each character came from). */
  glyphs: ReadGlyph[][];
  /** What was done to the image. */
  info: { inverted: boolean; smoothed: boolean; skewDeg: number; scale: number; capHeight: number; width: number; height: number };
  /** Set when nothing could be read. */
  empty: boolean;
  /** Why nothing was read, in plain words (null when something was). */
  reason: string | null;
}

/** Light-on-dark images are flipped so ink is dark. */
function normalisePolarity(g: Gray): { img: Gray; inverted: boolean } {
  const t = otsu(g);
  let dark = 0;
  for (const v of g.d) if (v < t) dark++;
  // The background is the majority side of the threshold.
  if (dark > g.d.length / 2) return { img: invert(g), inverted: true };
  return { img: g, inverted: false };
}

function maskOf(g: Gray): Uint8Array {
  return binarize(g, otsu(g));
}

/** Read notation from a greyscale image with the given letter templates. */
export function readImage(input: Gray, templates: readonly Template[], debug?: (processed: Gray) => void): ImageReading {
  const pol = normalisePolarity(input);
  let img = pol.img;
  const smoothed = noiseLevel(img) > 0.03;
  if (smoothed) img = blur3(img);

  // First look at native size: letter height, then rescale.
  let mask = maskOf(img);
  let comps = components(mask, img.w, img.h).filter((c) => c.area >= 4);
  const cap0 = estimateCapHeight(comps);
  const empty = (info: Partial<ImageReading["info"]> = {}): ImageReading => ({
    lines: [],
    glyphs: [],
    info: { inverted: pol.inverted, smoothed, skewDeg: 0, scale: 1, capHeight: 0, width: input.w, height: input.h, ...info },
    empty: true,
    reason: "No text was found in this image (it looks blank or too faint).",
  });
  if (!cap0 || comps.length < 1 || contrast(img) < 0.12) return empty();
  const f = Math.max(0.25, Math.min(5, CAP_TARGET / cap0));
  if (Math.abs(f - 1) > 0.1) img = scale(img, f);
  const bg = 1;
  mask = maskOf(img);
  const skew = estimateSkew(mask, img.w);
  if (Math.abs(skew) >= 0.3) {
    img = rotate(img, skew, bg);
    mask = maskOf(img);
  }
  comps = components(mask, img.w, img.h);
  debug?.(img);
  const capH = estimateCapHeight(comps.filter((c) => c.area >= 0.004 * CAP_TARGET * CAP_TARGET));
  if (!capH) return empty({ skewDeg: skew, scale: f });
  // Specks: far smaller than the smallest real mark (a full stop is about 0.1 × 0.1 cap height).
  const minArea = Math.max(4, 0.004 * capH * capH);
  const glyphs: Glyph[] = comps
    .filter((c) => c.area >= minArea && hOf(c) <= 2.2 * capH && wOf(c) <= 4 * capH && !touchesBorderOnly(c, img))
    .map((c: Component) => ({ x0: c.x0, y0: c.y0, x1: c.x1, y1: c.y1, pixels: c.pixels }));
  const lines = groupLines(glyphs, capH);

  const outLines: ReadLine[] = [];
  const outGlyphs: ReadGlyph[][] = [];
  const gapsAll: number[] = [];
  const perLine = lines.map((l) => {
    const gs = splitTouching(mergeFragments(l, capH), l, img.w, capH, templates);
    for (let k = 1; k < gs.length; k++) gapsAll.push((gs[k]!.box.x0 - gs[k - 1]!.box.x1 - 1) / capH);
    return gs;
  });
  const spaceT = wordGap(gapsAll);
  for (const gs of perLine) {
    const chars: ReadChar[] = [];
    gs.forEach((g, k) => {
      if (k > 0) {
        const gap = (g.box.x0 - gs[k - 1]!.box.x1 - 1) / capH;
        if (gap > spaceT) chars.push({ ch: " ", score: null, unsure: gap < spaceT * (1 + THRESHOLDS.spaceBand), alts: [] });
      }
      const r = g.result;
      if (r.ch.length === 2) {
        // A letter and its prime read as one blob: both characters are a guess.
        const single = r.ranking.find((x) => x.ch.length === 1)?.ch;
        chars.push({ ch: r.ch[0]!, score: round3(r.score), unsure: true, alts: single && single !== r.ch[0] ? [single] : [], firm: false });
        chars.push({ ch: r.ch[1]!, score: round3(r.score), unsure: true, alts: [], firm: false });
      } else {
        chars.push({
          ch: r.ch,
          score: round3(r.score),
          unsure: r.unsure,
          alts: r.alts.filter((a) => a.length === 1),
          ranking: r.ranking.filter((x) => x.ch.length === 1).map((x) => ({ ch: x.ch, score: round3(x.score) })),
          // Unsure for a reason the position in a move can't change (a poor match, a cut or a too-wide blob).
          firm: !r.why.some((w) => w !== "close"),
        });
      }
    });
    if (chars.length) {
      outLines.push({ chars });
      outGlyphs.push(gs);
    }
  }
  const info = { inverted: pol.inverted, smoothed, skewDeg: skew, scale: round3(f), capHeight: round3(cap0), width: input.w, height: input.h };
  const all = outGlyphs.flat();
  const poor = all.filter((g) => g.result.score < THRESHOLDS.minScore).length;
  if (all.length >= 8 && poor > THRESHOLDS.rejectShare * all.length) {
    return { lines: [], glyphs: [], info, empty: true, reason: `This image doesn't look like cube notation: ${poor} of ${all.length} marks in it match no letter well. Try a sharper, closer crop of just the moves, or type them.` };
  }
  return { lines: outLines, glyphs: outGlyphs, info, empty: outLines.length === 0, reason: outLines.length ? null : "No letters were found in this image." };
}

const round3 = (v: number) => Math.round(v * 1000) / 1000;

function contrast(g: Gray): number {
  let lo = 1;
  let hi = 0;
  const sorted = Float32Array.from(g.d).sort();
  lo = sorted[Math.floor(sorted.length * 0.01)] ?? 0;
  hi = sorted[Math.floor(sorted.length * 0.99)] ?? 1;
  return hi - lo;
}

/** A component hugging the image edge that isn't a letter (a frame or a cut-off shape). */
function touchesBorderOnly(c: Component, g: Gray): boolean {
  return (c.x0 === 0 || c.y0 === 0 || c.x1 === g.w - 1 || c.y1 === g.h - 1) && (wOf(c) > 0.9 * g.w || hOf(c) > 0.9 * g.h);
}

/** The gap (in cap heights) above which a gap is a space: split of the image's gaps into two groups, or a default. */
export function wordGap(gaps: readonly number[]): number {
  const fallback = 0.42;
  const v = gaps.filter((g) => g > -0.2).sort((a, b) => a - b);
  if (v.length < 3) return fallback;
  let best = -1;
  let bestT = fallback;
  for (let i = 1; i < v.length; i++) {
    const lo = v.slice(0, i);
    const hi = v.slice(i);
    const ml = lo.reduce((a, x) => a + x, 0) / lo.length;
    const mh = hi.reduce((a, x) => a + x, 0) / hi.length;
    const between = lo.length * hi.length * (mh - ml) ** 2;
    if (between > best) {
      best = between;
      bestT = (v[i - 1]! + v[i]!) / 2;
    }
  }
  // Only trust the split if the two groups really differ; otherwise use the default.
  const lo = v.filter((g) => g <= bestT);
  const hi = v.filter((g) => g > bestT);
  const ml = lo.length ? lo.reduce((a, x) => a + x, 0) / lo.length : 0;
  const mh = hi.length ? hi.reduce((a, x) => a + x, 0) / hi.length : 0;
  if (!lo.length || !hi.length || mh - ml < 0.18) return fallback;
  return Math.max(0.2, Math.min(0.9, bestT));
}

/** Classify a line's glyphs, splitting any blob that reads better as two characters (letters touching). */
function splitTouching(gs: Glyph[], line: Line, imgW: number, capH: number, templates: readonly Template[]): ReadGlyph[] {
  const out: ReadGlyph[] = [];
  const read = (g: Glyph): ReadGlyph => {
    const base = line.a + line.b * ((g.x0 + g.x1) / 2);
    const features = featuresOf(g.pixels, imgW, g, capH, base);
    return { box: { x0: g.x0, y0: g.y0, x1: g.x1, y1: g.y1 }, result: classify(features, templates), features };
  };
  for (const g of gs) {
    const whole = read(g);
    if (wOf(g) > 0.95 * capH || (wOf(g) > 0.7 * capH && whole.result.score < THRESHOLDS.minScore)) {
      const parts = trySplit(g, imgW, capH, read);
      if (parts && Math.min(...parts.map((p) => p.result.score)) > whole.result.score + 0.05) {
        // Cutting one blob in two is a guess: both halves are marked unsure, with the whole reading as an option.
        for (const part of parts) {
          part.result = { ...part.result, unsure: true, why: [...part.result.why, "split"], alts: [...new Set([...part.result.alts, whole.result.ch])].filter((c) => c !== part.result.ch).slice(0, 3) };
        }
        out.push(...parts);
        continue;
      }
    }
    out.push(whole);
  }
  return out;
}

function trySplit(g: Glyph, imgW: number, capH: number, read: (g: Glyph) => ReadGlyph): ReadGlyph[] | null {
  const w = wOf(g);
  const cols = new Array<number>(w).fill(0);
  for (const p of g.pixels) cols[(p % imgW) - g.x0]!++;
  let best: ReadGlyph[] | null = null;
  let bestScore = -1;
  for (let c = Math.floor(w * 0.25); c <= Math.ceil(w * 0.75); c++) {
    if (cols[c]! > 0.35 * capH) continue;
    const xs = g.x0 + c;
    const left = g.pixels.filter((p) => p % imgW < xs);
    const right = g.pixels.filter((p) => p % imgW >= xs);
    if (left.length < 4 || right.length < 4) continue;
    const box = (px: number[]): Glyph => {
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -1;
      let y1 = -1;
      for (const p of px) {
        const x = p % imgW;
        const y = Math.floor(p / imgW);
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
      return { x0, y0, x1, y1, pixels: px };
    };
    const parts = [read(box(left)), read(box(right))];
    const s = Math.min(...parts.map((p) => p.result.score));
    if (s > bestScore) {
      bestScore = s;
      best = parts;
    }
  }
  return best;
}
