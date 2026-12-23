import { describe, expect, it } from "vitest";
import { analyseMotion, assignPauses, fillFromSuggestions, markableBoundaries, smooth, type MotionSample } from "../../src/review/motion";
import { BOUNDARY_ORDER, NO_SKIPS } from "../../src/review/markers";

/** Deterministic pseudo-random noise. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

interface Plan {
  length: number;
  start: number;
  end: number;
  /** [from, to] seconds where turning stops briefly. */
  pauses: [number, number][];
  inspection?: [number, number];
  /** Motion level in pauses; by default the hands stop. Real hands often only slow down. */
  pauseLevel?: [number, number];
  fps?: number;
  seed?: number;
}

/** A motion trace like a real solve: still, (inspection), busy turning with dips, still. */
function trace(p: Plan): MotionSample[] {
  const fps = p.fps ?? 30;
  const r = rng(p.seed ?? 1);
  const out: MotionSample[] = [];
  for (let i = 0; i <= p.length * fps; i++) {
    const t = i / fps;
    let e = 0.4 + r() * 0.3; // camera noise
    if (p.inspection && t >= p.inspection[0] && t < p.inspection[1]) e = 1.5 + r() * 1.2;
    if (t >= p.start && t < p.end) e = 6 + r() * 5;
    const [lo, spread] = p.pauseLevel ?? [0.9, 0.6];
    for (const [a, b] of p.pauses) if (t >= a && t < b) e = lo + r() * spread;
    out.push({ t, e });
  }
  return out;
}

const TYPICAL: Plan = {
  length: 14,
  start: 2,
  end: 12,
  // cross 3.3, pairs 4.7 / 6.0 / 7.2, F2L 8.4, OLL 10.0
  pauses: [[3.3, 3.65], [4.7, 4.95], [6.0, 6.3], [7.2, 7.45], [8.4, 8.8], [10.0, 10.4]],
};

describe("analyseMotion", () => {
  it("finds start, end and every step of a typical solve", () => {
    const a = analyseMotion(trace(TYPICAL));
    expect(a.problem).toBeNull();
    expect(a.solve!.start).toBeCloseTo(2, 0);
    expect(a.solve!.end).toBeCloseTo(12, 0);
    const want = { start: 2, cross: 3.3, pair1: 4.7, pair2: 6.0, pair3: 7.2, f2l: 8.4, oll: 10.0, end: 12 };
    for (const [id, t] of Object.entries(want)) expect(Math.abs(a.suggestions[id as keyof typeof want]! - t), id).toBeLessThan(0.15);
  });

  it("suggestions are in boundary order", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const a = analyseMotion(trace({ ...TYPICAL, seed }));
      const times = BOUNDARY_ORDER.map((b) => a.suggestions[b]).filter((t): t is number => t !== undefined);
      expect([...times].sort((x, y) => x - y)).toEqual(times);
    }
  });

  it("ignores gentle inspection movement well before the solve", () => {
    const a = analyseMotion(trace({ ...TYPICAL, length: 20, start: 8, end: 18, inspection: [1, 5.5], pauses: TYPICAL.pauses.map(([x, y]) => [x + 6, y + 6]) }));
    expect(a.solve!.start).toBeCloseTo(8, 0);
  });

  it("leaves optional pairs empty rather than inventing them when there are few dips", () => {
    const a = analyseMotion(trace({ ...TYPICAL, pauses: [[3.3, 3.65], [8.4, 8.8], [10.0, 10.4]] }));
    expect(a.suggestions.cross).toBeCloseTo(3.3, 1);
    expect(a.suggestions.f2l).toBeCloseTo(8.4, 1);
    expect(a.suggestions.oll).toBeCloseTo(10.0, 1);
    expect(a.suggestions.pair1 ?? a.suggestions.pair2 ?? a.suggestions.pair3).toBeUndefined();
  });

  it("with a PLL skip, motion stopping marks OLL complete", () => {
    const targets = markableBoundaries({ oll: false, pll: true });
    expect(targets.at(-1)).toBe("oll");
    const a = analyseMotion(trace(TYPICAL), targets);
    expect(a.suggestions.oll).toBeCloseTo(12, 0);
    expect(a.suggestions.end).toBeUndefined();
  });

  it("explains when there is nothing to find", () => {
    expect(analyseMotion(trace({ length: 8, start: 99, end: 99, pauses: [] })).problem).toMatch(/enough difference/);
    expect(analyseMotion([{ t: 0, e: 1 }]).problem).toMatch(/too short/);
    // Only a brief twitch: no long stretch of movement.
    expect(analyseMotion(trace({ length: 4, start: 2, end: 2.7, pauses: [] })).problem).toMatch(/No long stretch/);
  });

  it("finds steps where the hands only slow down instead of stopping", () => {
    // Busy at 6–11, the hands slowing to about half that between steps: far above
    // the stillness before the solve, as in real footage.
    for (let seed = 1; seed <= 10; seed++) {
      const a = analyseMotion(trace({ ...TYPICAL, seed, pauseLevel: [4.7, 0.5] }));
      expect(Math.abs(a.suggestions.cross! - 3.3), `seed ${seed}`).toBeLessThan(0.15);
      expect(Math.abs(a.suggestions.f2l! - 8.4), `seed ${seed}`).toBeLessThan(0.15);
      expect(Math.abs(a.suggestions.oll! - 10.0), `seed ${seed}`).toBeLessThan(0.15);
    }
  });

  it("doesn't use a pause right at the end of the solve as a step end", () => {
    const a = analyseMotion(trace({ ...TYPICAL, pauses: [[3.3, 3.65], [8.4, 8.8], [11.6, 11.8]] }));
    expect(a.pauses.some((p) => p.start > 11.5)).toBe(true);
    expect(a.suggestions.oll).toBeUndefined();
  });

  it("works at low sample rates (fallback scanning)", () => {
    const a = analyseMotion(trace({ ...TYPICAL, fps: 8 }));
    expect(a.solve!.start).toBeCloseTo(2, 0);
    expect(Math.abs(a.suggestions.f2l! - 8.4)).toBeLessThan(0.3);
  });
});

describe("assignPauses", () => {
  it("prefers the dip nearest where the step usually ends", () => {
    const pauses = [
      { start: 1.0, end: 1.2, strength: 0.8 }, // 10%: cross
      { start: 3.0, end: 3.3, strength: 0.8 }, // 30%: too early for OLL
      { start: 8.0, end: 8.3, strength: 0.8 }, // 80%: OLL
    ];
    expect(assignPauses(["cross", "oll"], pauses, { start: 0, end: 10 })).toEqual([0, 2]);
  });
});

describe("fillFromSuggestions", () => {
  it("fills only empty marks and never breaks the order", () => {
    const res = fillFromSuggestions({ cross: 3.5 }, NO_SKIPS, { start: 2, cross: 3.3, pair1: 3.4, f2l: 8.4, oll: 10, end: 12 }, 14);
    expect(res.markers).toEqual({ start: 2, cross: 3.5, f2l: 8.4, oll: 10, end: 12 });
    expect(res.filled).toEqual(["start", "f2l", "oll", "end"]);
    expect(res.conflicts).toEqual(["pair1"]); // 3.4 is before the user's own cross mark
  });

  it("skips derived boundaries", () => {
    const res = fillFromSuggestions({}, { oll: true, pll: false }, { start: 1, cross: 2, f2l: 5, oll: 6, end: 9 }, 10);
    expect(res.markers.oll).toBeUndefined();
    expect(res.filled).toEqual(["start", "cross", "f2l", "end"]);
  });
});

describe("smooth", () => {
  it("averages over a centred window", () => {
    const s = smooth([0, 0, 3, 0, 0].map((e, i) => ({ t: i * 0.1, e })), 0.25);
    expect(s[2]!.e).toBeCloseTo(1, 5);
    expect(s[0]!.e).toBeCloseTo(0, 5);
  });
});

describe("expected step ends from the solve's own moves", () => {
  // A slow cross (ends at 30% of the solve) with a regrip pause early on, at 13%.
  const SLOW_CROSS: Plan = {
    length: 14,
    start: 2,
    end: 12,
    pauses: [[3.3, 3.6], [5.0, 5.35], [6.2, 6.45], [7.2, 7.45], [8.0, 8.25], [8.8, 9.2], [10.4, 10.8]],
  };
  const fromMoves = { cross: 0.3, pair1: 0.42, pair2: 0.52, pair3: 0.6, f2l: 0.68, oll: 0.84 };

  it("typical splits take the early regrip for the cross", () => {
    const a = analyseMotion(trace(SLOW_CROSS));
    expect(a.suggestions.cross).toBeCloseTo(3.3, 0);
  });

  it("turn-count fractions pick the real cross end and every later step", () => {
    const a = analyseMotion(trace(SLOW_CROSS), BOUNDARY_ORDER, fromMoves);
    const want = { cross: 5.0, pair1: 6.2, pair2: 7.2, pair3: 8.0, f2l: 8.8, oll: 10.4 };
    for (const [id, t] of Object.entries(want)) expect(Math.abs(a.suggestions[id as keyof typeof want]! - t), id).toBeLessThan(0.15);
  });
});
