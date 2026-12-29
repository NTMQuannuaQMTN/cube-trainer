/**
 * Renders the tier B fixtures: labelled synthetic images of scrambles and
 * move lists, drawn in Chrome with canvas (fonts, sizes, dark mode, blur,
 * noise, JPEG, tilt, uneven light), and writes them with a manifest of
 * truths to tests/scan/tier-b/. Run once, then commit the files: they are
 * frozen fixtures, not regenerated per test run (fonts differ by machine).
 *
 *   npx playwright test -c tests/scan/generate.config.ts
 *
 * Template fonts below are the fonts the reader builds its letter shapes
 * from (fixed before the reader existed); every image records whether its
 * font is one of them, so results can be split into seen / held-out fonts.
 */
import { test } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { LABELLED_SOLVES } from "../unit/fixtures/labelled-solves";
import { moveLines, SCRAMBLES, solveTimes, timedText } from "./fixtures";

export const TEMPLATE_FONTS = ["Arial", "Helvetica", "Verdana", "Menlo", "Courier New", "Times New Roman"];
const HELD_OUT_FONTS = ["Georgia", "Trebuchet MS", "Avenir Next", "Monaco", "Futura", "Gill Sans", "Tahoma"];

const OUT = join(process.cwd(), "tests/scan/tier-b");

interface Render {
  lines: string[];
  font: string;
  weight: number;
  size: number;
  fg: string;
  bg: string;
  blur: number;
  noise: number;
  jpeg: number | null;
  rotate: number;
  shade: number;
  seed: number;
  blank?: boolean;
}

interface Entry {
  id: string;
  file: string;
  kind: "scramble" | "moves";
  category: "clean" | "confusable" | "illegal" | "state" | "empty";
  note: string;
  truth: string[];
  times?: number[];
  solve?: number;
  font: string;
  templateFont: boolean;
  variant: string;
  render: Omit<Render, "lines">;
}

const base: Omit<Render, "lines" | "font" | "seed"> = { weight: 400, size: 28, fg: "#111111", bg: "#ffffff", blur: 0, noise: 0, jpeg: null, rotate: 0, shade: 0 };

type Variant = { name: string; held: boolean; r: Partial<Render>; wrap?: boolean };
const SCRAMBLE_VARIANTS: Variant[] = [
  { name: "clean", held: false, r: {} },
  { name: "heldout", held: true, r: {} },
  { name: "dark", held: true, r: { size: 24, fg: "#e8e8e8", bg: "#1c1f24" } },
  { name: "small", held: false, r: { size: 13 } },
  { name: "degraded", held: true, r: { size: 22, blur: 0.8, noise: 0.06, jpeg: 0.55 } },
  { name: "tilted", held: true, r: { size: 26, rotate: 2.5, fg: "#3b4a5a", bg: "#d9e2ec", shade: 0.25 }, wrap: true },
];
const MOVE_VARIANTS: Variant[] = [
  { name: "clean", held: false, r: { size: 22 } },
  { name: "heldout", held: true, r: { size: 22 } },
  { name: "degraded", held: true, r: { size: 18, blur: 0.7, noise: 0.05, jpeg: 0.6 } },
];

const split = (s: string) => s.split(/\s+/).filter(Boolean);
const tokensOf = (text: string) => split(moveLines(text).join(" "));

function specs(): { entry: Omit<Entry, "file">; lines: string[] }[] {
  const out: { entry: Omit<Entry, "file">; lines: string[] }[] = [];
  let seed = 1;
  const pick = (held: boolean, i: number) => (held ? HELD_OUT_FONTS[i % HELD_OUT_FONTS.length]! : TEMPLATE_FONTS[i % TEMPLATE_FONTS.length]!);
  SCRAMBLES.forEach((s, i) => {
    SCRAMBLE_VARIANTS.forEach((v, j) => {
      const font = pick(v.held, i + j);
      const toks = split(s);
      const lines = v.wrap ? [toks.slice(0, 11).join(" "), toks.slice(11).join(" ")] : [s];
      const weight = v.name === "heldout" && i % 2 === 1 ? 700 : 400;
      out.push({
        entry: { id: `B-scr-${i + 1}-${v.name}`, kind: "scramble", category: "clean", note: `scramble S${i + 1}, ${v.name}`, truth: toks, font, templateFont: !v.held, variant: v.name, render: { ...base, ...v.r, font, weight, seed: seed++ } },
        lines,
      });
    });
  });
  LABELLED_SOLVES.forEach((s, i) => {
    MOVE_VARIANTS.forEach((v, j) => {
      const font = pick(v.held, i + j + 2);
      out.push({
        entry: { id: `B-mov-${i + 1}-${v.name}`, kind: "moves", category: "clean", note: `labelled solve ${i + 1}, ${v.name}`, truth: tokensOf(s.text), solve: i, font, templateFont: !v.held, variant: v.name, render: { ...base, ...v.r, font, seed: seed++ } },
        lines: moveLines(s.text),
      });
    });
  });
  [0, 3].forEach((i, k) => {
    const s = LABELLED_SOLVES[i]!;
    const variants: Variant[] = [
      { name: "timed-clean", held: false, r: { size: 18 } },
      { name: "timed-dark", held: true, r: { size: 18, fg: "#e8e8e8", bg: "#1c1f24" } },
    ];
    variants.forEach((v, j) => {
      const font = pick(v.held, k * 2 + j + 1);
      out.push({
        entry: { id: `B-mov-${i + 1}-${v.name}`, kind: "moves", category: "clean", note: `labelled solve ${i + 1}, every turn timed, ${v.name}`, truth: tokensOf(s.text), times: solveTimes(s.text), solve: i, font, templateFont: !v.held, variant: v.name, render: { ...base, ...v.r, font, seed: seed++ } },
        lines: timedText(s.text).split("\n"),
      });
    });
  });
  // A wrong turn in the picture itself (legal notation, the cube ends unsolved).
  {
    const s = LABELLED_SOLVES[0]!;
    const lines = moveLines(s.text);
    lines[2] = lines[2]!.replace("U'", "U"); // pair 1 line "U R U' R'" → "U R U R'"
    out.push({
      entry: { id: "B-mov-1-wrongturn", kind: "moves", category: "state", note: "labelled solve 1 with U for U' in pair 1, as shown in the image", truth: tokensOf(s.text), solve: 0, font: "Arial", templateFont: true, variant: "clean", render: { ...base, size: 22, font: "Arial", seed: seed++ } },
      lines,
    });
  }
  // Illegal in a scramble: a wide turn shown in the image.
  {
    const toks = split(SCRAMBLES[2]!);
    const shown = [...toks];
    shown[3] = "Rw'";
    out.push({
      entry: { id: "B-scr-3-wide", kind: "scramble", category: "illegal", note: "scramble S3 with Rw' shown in place of R'", truth: toks.map((t, k) => (k === 3 ? "?" : t)), font: "Helvetica", templateFont: true, variant: "clean", render: { ...base, font: "Helvetica", seed: seed++ } },
      lines: [shown.join(" ")],
    });
  }
  // Nothing to read.
  out.push({ entry: { id: "B-empty-blank", kind: "scramble", category: "empty", note: "blank white image", truth: [], font: "-", templateFont: false, variant: "blank", render: { ...base, font: "Arial", seed: seed++, blank: true } }, lines: [""] });
  out.push({ entry: { id: "B-empty-noise", kind: "moves", category: "empty", note: "grey noise only, no text", truth: [], font: "-", templateFont: false, variant: "blank", render: { ...base, font: "Arial", noise: 0.15, bg: "#9a9a9a", seed: seed++, blank: true } }, lines: [""] });
  return out;
}

test("render tier B fixtures", async ({ page }) => {
  test.setTimeout(180_000);
  mkdirSync(OUT, { recursive: true });
  await page.setContent("<!doctype html><html><body></body></html>");
  const manifest: Entry[] = [];
  for (const { entry, lines } of specs()) {
    const dataUrl = await page.evaluate(
      async ({ r }) => {
        await document.fonts.ready;
        let s = r.seed >>> 0;
        const rnd = () => {
          s = (s + 0x6d2b79f5) | 0;
          let t = Math.imul(s ^ (s >>> 15), 1 | s);
          t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
          return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
        const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
        const font = `${r.weight} ${r.size}px "${r.font}"`;
        const probe = document.createElement("canvas").getContext("2d")!;
        probe.font = font;
        const lineH = Math.round(r.size * 1.6);
        const pad = Math.round(r.size * 1.2);
        const textW = r.blank ? 600 : Math.max(...r.lines.map((l) => probe.measureText(l).width));
        const textH = r.blank ? 60 : lineH * r.lines.length;
        const rad = (r.rotate * Math.PI) / 180;
        const W = Math.ceil(Math.abs(textW * Math.cos(rad)) + Math.abs(textH * Math.sin(rad)) + 2 * pad);
        const H = Math.ceil(Math.abs(textW * Math.sin(rad)) + Math.abs(textH * Math.cos(rad)) + 2 * pad);
        const c = document.createElement("canvas");
        c.width = W;
        c.height = H;
        const ctx = c.getContext("2d")!;
        ctx.fillStyle = r.bg;
        ctx.fillRect(0, 0, W, H);
        if (!r.blank) {
          ctx.save();
          ctx.translate(W / 2, H / 2);
          ctx.rotate(rad);
          ctx.translate(-textW / 2, -textH / 2);
          if (r.blur > 0) ctx.filter = `blur(${r.blur}px)`;
          ctx.font = font;
          ctx.fillStyle = r.fg;
          ctx.textBaseline = "alphabetic";
          r.lines.forEach((l, k) => ctx.fillText(l, 0, k * lineH + r.size * 1.15));
          ctx.restore();
        }
        if (r.shade > 0) {
          const g = ctx.createLinearGradient(0, 0, W, H);
          g.addColorStop(0, "rgba(255,255,255,1)");
          g.addColorStop(1, `rgba(${Math.round(255 * (1 - r.shade))},${Math.round(255 * (1 - r.shade))},${Math.round(255 * (1 - r.shade))},1)`);
          ctx.globalCompositeOperation = "multiply";
          ctx.fillStyle = g;
          ctx.fillRect(0, 0, W, H);
          ctx.globalCompositeOperation = "source-over";
        }
        if (r.noise > 0) {
          const img = ctx.getImageData(0, 0, W, H);
          const d = img.data;
          for (let i = 0; i < d.length; i += 4) {
            const n = gauss() * r.noise * 255;
            for (let k = 0; k < 3; k++) d[i + k] = Math.max(0, Math.min(255, d[i + k]! + n));
          }
          ctx.putImageData(img, 0, 0);
        }
        return r.jpeg !== null ? c.toDataURL("image/jpeg", r.jpeg) : c.toDataURL("image/png");
      },
      { r: { ...entry.render, lines } },
    );
    const ext = dataUrl.startsWith("data:image/jpeg") ? "jpg" : "png";
    const file = `${entry.id}.${ext}`;
    writeFileSync(join(OUT, file), Buffer.from(dataUrl.split(",")[1]!, "base64"));
    manifest.push({ ...entry, file });
  }
  writeFileSync(
    join(OUT, "manifest.json"),
    `${JSON.stringify({ frozen: "2026-12-29", generator: "tests/scan/generate-tier-b.spec.ts", templateFonts: TEMPLATE_FONTS, heldOutFonts: HELD_OUT_FONTS, fixtures: manifest }, null, 1)}\n`,
  );
});
