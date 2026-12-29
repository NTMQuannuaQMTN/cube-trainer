/**
 * The OCR's image steps, in Node, on small drawn bitmaps (no canvas or fonts:
 * reading letters needs templates rendered in a browser, so that is covered
 * by tier B in tests/e2e/scan-eval.spec.ts).
 */
import { describe, expect, it } from "vitest";
import { binarize, blur3, components, fromRGBA, gray, invert, noiseLevel, otsu, rotate } from "../../src/review/ocr/image";
import { estimateSkew, readImage } from "../../src/review/ocr/reader";
import { checkImageFile, MAX_IMAGE_BYTES } from "../../src/review/ocr/scanImage";

/** White page with dark rectangles. */
function page(w: number, h: number, rects: [number, number, number, number][], ink = 0.1) {
  const g = gray(w, h, 0.95);
  for (const [x0, y0, x1, y1] of rects) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) g.d[y * w + x] = ink;
  return g;
}

describe("OCR image steps", () => {
  it("reads RGBA as luminance, transparent as paper", () => {
    const g = fromRGBA(new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255, 0, 0, 0, 0]), 3, 1);
    expect([...g.d].map((v) => Math.round(v * 100) / 100)).toEqual([0, 1, 1]);
  });

  it("separates ink from paper (Otsu) and finds each mark", () => {
    const g = page(60, 30, [[5, 5, 15, 25], [25, 5, 35, 25], [45, 20, 50, 25]]);
    const t = otsu(g);
    expect(t).toBeGreaterThan(0.1);
    expect(t).toBeLessThan(0.95);
    const comps = components(binarize(g, t), g.w, g.h).sort((a, b) => a.x0 - b.x0);
    expect(comps.map((c) => [c.x0, c.y0, c.x1, c.y1, c.area])).toEqual([[5, 5, 14, 24, 200], [25, 5, 34, 24, 200], [45, 20, 49, 24, 25]]);
  });

  it("inverts, smooths and measures noise", () => {
    const g = page(20, 20, [[5, 5, 15, 15]]);
    expect(invert(g).d[0]).toBeCloseTo(0.05);
    expect(noiseLevel(g)).toBeLessThan(0.01);
    const noisy = gray(40, 40, 0.9);
    let seed = 7;
    for (let i = 0; i < noisy.d.length; i++) noisy.d[i] = 0.9 - ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31) * 0.4;
    expect(noiseLevel(noisy)).toBeGreaterThan(noiseLevel(blur3(noisy)));
  });

  it("finds the tilt of a line of marks and undoes it", () => {
    const rects: [number, number, number, number][] = [];
    for (let k = 0; k < 12; k++) rects.push([10 + k * 22, 40, 24 + k * 22, 70]);
    const flat = page(300, 110, rects);
    const tilted = rotate(flat, 4, 0.95);
    const t = otsu(tilted);
    const skew = estimateSkew(binarize(tilted, t), tilted.w);
    expect(Math.abs(Math.abs(skew) - 4)).toBeLessThanOrEqual(1);
    const back = rotate(tilted, skew, 0.95);
    expect(Math.abs(estimateSkew(binarize(back, otsu(back)), back.w))).toBeLessThanOrEqual(1);
  });

  it("a blank image reads as nothing, with a reason, never as moves", () => {
    const r = readImage(gray(200, 80, 0.97), []);
    expect(r).toMatchObject({ empty: true, lines: [] });
    expect(r.reason).toMatch(/No text was found/);
  });

  it("image files: type and a 25 MiB cap are checked first (mocked sizes)", () => {
    expect(checkImageFile({ name: "a.png", type: "image/png", size: MAX_IMAGE_BYTES })).toEqual({ ok: true });
    expect(checkImageFile({ name: "a.png", type: "image/png", size: MAX_IMAGE_BYTES + 1 })).toMatchObject({ ok: false });
    expect(checkImageFile({ name: "a.mp4", type: "video/mp4", size: 10 })).toMatchObject({ ok: false, message: expect.stringMatching(/isn't an image/) });
  });
});
