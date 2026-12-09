import { describe, expect, it } from "vitest";
import {
  applySkipChange,
  compareVideoMeta,
  computeBreakdown,
  effectiveTimes,
  nextBoundaryToMark,
  validateAll,
  validateMarker,
  type Markers,
  type VideoMeta,
} from "../../src/review/markers";

const none = { oll: false, pll: false };
const full: Markers = { start: 1, cross: 3.5, pair1: 6, pair2: 8.5, pair3: 11, f2l: 13, oll: 15.5, end: 18 };

describe("marker validation", () => {
  it("accepts a correctly ordered marker inside the video", () => {
    expect(validateMarker({ start: 1, f2l: 10 }, none, "cross", 3, 20)).toBeNull();
  });

  it("rejects times outside the video", () => {
    expect(validateMarker({}, none, "start", -0.5, 20)).toMatch(/before the start/);
    expect(validateMarker({}, none, "end", 20.5, 20)).toMatch(/past the end/);
    expect(validateMarker({}, none, "end", Number.NaN, 20)).toMatch(/valid time/);
    expect(validateMarker({}, none, "end", 20, 20)).toBeNull();
  });

  it("rejects invalid ordering against the nearest marked neighbours", () => {
    expect(validateMarker({ start: 2 }, none, "cross", 1.5, 20)).toMatch(/after Solve start/);
    expect(validateMarker({ start: 2, oll: 10 }, none, "f2l", 11, 20)).toMatch(/before OLL complete/);
    // Equal timestamps are rejected unless the stage is marked as skipped.
    expect(validateMarker({ f2l: 10 }, none, "oll", 10, 20)).toMatch(/after F2L pair 4/);
  });

  it("skips over unmarked optional pair boundaries when checking order", () => {
    expect(validateMarker({ cross: 3, f2l: 12 }, none, "pair2", 7, 20)).toBeNull();
    expect(validateMarker({ cross: 3, pair1: 6, f2l: 12 }, none, "pair2", 5, 20)).toMatch(/after F2L pair 1/);
  });

  it("refuses to set a boundary that a skip derives automatically", () => {
    expect(validateMarker({ f2l: 10 }, { oll: true, pll: false }, "oll", 11, 20)).toMatch(/skipped/);
  });

  it("re-validates a whole set (e.g. after the video turns out shorter)", () => {
    expect(validateAll(full, none, 30)).toEqual([]);
    expect(validateAll(full, none, 16)).toEqual([expect.stringMatching(/Solve complete.*past the end/)]);
    expect(validateAll({ start: 5, cross: 4 }, none, 30)).toHaveLength(1);
  });
});

describe("phase breakdown", () => {
  it("computes all phases and individual pairs when every boundary is marked", () => {
    const b = computeBreakdown(full, none);
    expect(b.complete).toBe(true);
    expect(b.cross.value).toBeCloseTo(2.5);
    expect(b.f2l.value).toBeCloseTo(9.5);
    expect(b.pairs.map((p) => p.value)).toEqual([2.5, 2.5, 2.5, 2]);
    expect(b.oll.value).toBeCloseTo(2.5);
    expect(b.pll.value).toBeCloseTo(2.5);
    expect(b.total.value).toBeCloseTo(17);
  });

  it("never invents individual pair times when intermediate pair markers are missing", () => {
    const { pair1, pair2, ...rest } = full;
    void pair1;
    void pair2;
    const b = computeBreakdown(rest, none);
    expect(b.complete).toBe(true); // pair markers are optional
    expect(b.f2l.value).toBeCloseTo(9.5); // total F2L is still known
    expect(b.pairs[0]).toMatchObject({ value: null, status: "missing" });
    expect(b.pairs[1]).toMatchObject({ value: null, status: "missing" });
    expect(b.pairs[2]).toMatchObject({ value: null, status: "missing" }); // needs pair2
    expect(b.pairs[3].value).toBeCloseTo(2); // pair3 → f2l both known
  });

  it("reports missing required boundaries and leaves dependent phases unknown", () => {
    const b = computeBreakdown({ start: 1, cross: 3 }, none);
    expect(b.complete).toBe(false);
    expect(b.missingRequired).toEqual(["f2l", "oll", "end"]);
    expect(b.cross.value).toBeCloseTo(2);
    expect(b.f2l.value).toBeNull();
    expect(b.total.value).toBeNull();
  });

  it("treats an OLL skip as a zero-duration stage", () => {
    const skips = { oll: true, pll: false };
    const m = applySkipChange(full, skips);
    expect(m.oll).toBeUndefined();
    const b = computeBreakdown(m, skips);
    expect(b.oll).toEqual({ value: 0, status: "skipped" });
    expect(b.pll.value).toBeCloseTo(5); // f2l(13) → end(18)
    expect(b.complete).toBe(true);
    expect(b.missingRequired).not.toContain("oll");
  });

  it("treats a PLL skip as a zero-duration stage ending the solve", () => {
    const skips = { oll: false, pll: true };
    const m = applySkipChange({ start: 1, cross: 3, f2l: 12, oll: 15, end: 18 }, skips);
    expect(m.end).toBeUndefined();
    const b = computeBreakdown(m, skips);
    expect(b.pll).toEqual({ value: 0, status: "skipped" });
    expect(effectiveTimes(m, skips).end).toBe(15);
    expect(b.total.value).toBeCloseTo(14);
  });

  it("keeps the solve-end time when PLL skip is ticked before OLL was marked", () => {
    const skips = { oll: false, pll: true };
    const m = applySkipChange({ start: 1, cross: 3, f2l: 12, end: 18 }, skips);
    expect(m).toMatchObject({ oll: 18 });
    expect(computeBreakdown(m, skips).total.value).toBeCloseTo(17);
  });

  it("handles both last-layer stages skipped", () => {
    const skips = { oll: true, pll: true };
    const m = applySkipChange({ start: 0.5, cross: 3, f2l: 12.5 }, skips);
    const b = computeBreakdown(m, skips);
    expect(b.complete).toBe(true);
    expect(b.oll.status).toBe("skipped");
    expect(b.pll.status).toBe("skipped");
    expect(b.total.value).toBeCloseTo(12);
  });

  it("suggests the next boundary to mark, optionally skipping pairs", () => {
    expect(nextBoundaryToMark({}, none, true)).toBe("start");
    expect(nextBoundaryToMark({ start: 1, cross: 2 }, none, true)).toBe("pair1");
    expect(nextBoundaryToMark({ start: 1, cross: 2 }, none, false)).toBe("f2l");
    expect(nextBoundaryToMark({ start: 1, cross: 2, f2l: 5 }, { oll: true, pll: false }, false)).toBe("end");
    expect(nextBoundaryToMark(full, none, true)).toBeNull();
  });
});

describe("video metadata matching for reattachment", () => {
  const saved: VideoMeta = { name: "solve.mp4", size: 1000, lastModified: 5, type: "video/mp4", durationSec: 24.3 };
  it("matches identical metadata", () => {
    expect(compareVideoMeta(saved, { ...saved }).verdict).toBe("match");
  });
  it("asks for confirmation when only the name or modified time differ", () => {
    const r = compareVideoMeta(saved, { ...saved, name: "copy.mp4", lastModified: 9 });
    expect(r.verdict).toBe("probable");
    expect(r.differences).toHaveLength(2);
  });
  it("refuses when size or duration differ", () => {
    expect(compareVideoMeta(saved, { ...saved, size: 999 }).verdict).toBe("mismatch");
    expect(compareVideoMeta(saved, { ...saved, durationSec: 30 }).verdict).toBe("mismatch");
  });
});
