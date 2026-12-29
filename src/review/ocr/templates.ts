/**
 * Letter shapes for the scanner, drawn in the browser with canvas from fonts
 * already on the device (nothing is downloaded). Built once per page.
 *
 * The font list was fixed before the test images were made (see
 * tests/scan/tier-b/manifest.json, "templateFonts"), so results on images in
 * other fonts measure how well this generalises. Fonts that aren't installed
 * are skipped.
 */
import { components } from "./image";
import { featuresOf, type Template } from "./reader";

export const TEMPLATE_FONTS = ["Arial", "Helvetica", "Verdana", "Menlo", "Courier New", "Times New Roman"];
const WEIGHTS = [400, 700];

/** Characters the scanner knows. Several drawings of the prime all read as '. */
export const ALPHABET = "URFDLBurfdlbwMESxyz0123456789.:@()";
const PRIMES = ["'", "’", "′"];
/** Letters whose prime may touch them in a blurred image. */
const TOUCHING_BASES = "URFDLBurfdlbMESxyz";

const SIZE = 64;

function available(ctx: CanvasRenderingContext2D, family: string): boolean {
  const sample = "URFDLB urfdlb MES xyz 0123456789 '";
  return ["monospace", "serif", "sans-serif"].some((fallback) => {
    ctx.font = `${SIZE}px ${fallback}`;
    const a = ctx.measureText(sample).width;
    ctx.font = `${SIZE}px "${family}", ${fallback}`;
    return ctx.measureText(sample).width !== a;
  });
}

function draw(ctx: CanvasRenderingContext2D, text: string, font: string): { pixels: number[]; x0: number; y0: number; x1: number; y1: number } | null {
  const { width: W, height: H } = ctx.canvas;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "#000";
  ctx.font = font;
  ctx.textBaseline = "alphabetic";
  ctx.fillText(text, SIZE * 0.5, SIZE * 1.5);
  const data = ctx.getImageData(0, 0, W, H).data;
  const mask = new Uint8Array(W * H);
  for (let i = 0; i < mask.length; i++) mask[i] = data[i * 4]! < 128 ? 1 : 0;
  const comps = components(mask, W, H);
  if (!comps.length) return null;
  const pixels = comps.flatMap((c) => c.pixels);
  return { pixels, x0: Math.min(...comps.map((c) => c.x0)), y0: Math.min(...comps.map((c) => c.y0)), x1: Math.max(...comps.map((c) => c.x1)), y1: Math.max(...comps.map((c) => c.y1)) };
}

let cache: Template[] | null = null;

export function buildTemplates(): Template[] {
  if (cache) return cache;
  const canvas = document.createElement("canvas");
  canvas.width = SIZE * 3;
  canvas.height = SIZE * 2.2;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const out: Template[] = [];
  for (const family of TEMPLATE_FONTS) {
    if (!available(ctx, family)) continue;
    for (const weight of WEIGHTS) {
      const font = `${weight} ${SIZE}px "${family}"`;
      const H = draw(ctx, "H", font);
      if (!H) continue;
      const capH = H.y1 - H.y0 + 1;
      const baseline = H.y1 + 1;
      const add = (ch: string, text: string) => {
        const g = draw(ctx, text, font);
        if (!g) return;
        out.push({ ch, font: `${family} ${weight}`, ...featuresOf(g.pixels, canvas.width, g, capH, baseline) });
      };
      for (const ch of ALPHABET) add(ch, ch);
      for (const p of PRIMES) add("'", p);
      // A letter with its prime blurred into it (one blob): the letter's and the prime's own
      // pixels, the prime moved left until it touches. Read back as two unsure characters.
      const prime = draw(ctx, "'", font);
      if (prime) {
        for (const ch of TOUCHING_BASES) {
          const g = draw(ctx, ch, font);
          if (!g) continue;
          const dx = g.x1 - 1 - prime.x0;
          const pixels = [...g.pixels, ...prime.pixels.map((q) => q + dx)];
          const box = { x0: g.x0, y0: Math.min(g.y0, prime.y0), x1: Math.max(g.x1, prime.x1 + dx), y1: Math.max(g.y1, prime.y1) };
          out.push({ ch: `${ch}'`, font: `${family} ${weight}`, ...featuresOf(pixels, canvas.width, box, capH, baseline) });
        }
      }
    }
  }
  cache = out;
  return out;
}
