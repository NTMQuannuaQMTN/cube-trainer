import { describe, expect, it } from "vitest";
import { adviseSlowest, adviseSlowestPhase } from "../../src/coach/phaseAdvice";
import type { Markers, Skips } from "../../src/review/markers";
import { buildSolveSummary, earlierReviews } from "../../src/review/solveSummary";
import type { Attempt, RecognitionAttempt, SolveReview } from "../../src/storage/model";

const NO_SKIPS: Skips = { oll: false, pll: false };

function review(id: string, markers: Markers, extra: Partial<SolveReview> = {}): SolveReview {
  return {
    id,
    createdAt: 1000,
    updatedAt: 1000,
    video: null,
    markers,
    skips: NO_SKIPS,
    oll: { kind: "unknown" },
    pll: { kind: "unknown" },
    confirmedAt: null,
    sample: false,
    ...extra,
  };
}

/** Cross 2.0, F2L 8.0 (pairs 1.5/2.5/2.0/2.0), OLL 1.5, PLL 2.5 → total 14.0. */
const FULL: Markers = { start: 1, cross: 3, pair1: 4.5, pair2: 7, pair3: 9, f2l: 11, oll: 12.5, end: 15 };
const NONE = { attempts: [] as Attempt[], recognition: [] as RecognitionAttempt[] };

describe("buildSolveSummary", () => {
  it("summarises a fully marked solve", () => {
    const s = buildSolveSummary(review("r", FULL), []);
    expect(s.totalSec).toBeCloseTo(14);
    expect(s.segments.map((x) => x.phases)).toEqual([["cross"], ["f2l"], ["oll"], ["pll"]]);
    expect(s.segments.map((x) => x.durationSec)).toEqual([2, 8, 1.5, 2.5]);
    expect(s.phases.map((p) => Math.round(p.share! * 1000) / 1000)).toEqual([0.143, 0.571, 0.107, 0.179]);
    expect(s.leadingUnknown).toEqual([]);
    expect(s.trailingUnknown).toEqual([]);
    expect(s.pairTicks).toEqual([4.5, 7, 9]);
    expect(s.pairs).toEqual([1.5, 2.5, 2, 2]);
    expect(s.slowest).toEqual({ kind: "known", phase: "f2l" });
    expect(s.outOfOrder).toBe(false);
  });

  it("never invents recognition/execution: split is null unless supplied", () => {
    const s = buildSolveSummary(review("r", FULL), []);
    expect(s.phases.every((p) => p.split === null)).toBe(true);
    const withSplit = buildSolveSummary(review("r", FULL), [], { splits: { pll: { recognitionSec: 0.8, executionSec: 1.7 } } });
    expect(withSplit.phases.find((p) => p.id === "pll")!.split).toEqual({ recognitionSec: 0.8, executionSec: 1.7 });
    expect(withSplit.phases.find((p) => p.id === "oll")!.split).toBeNull();
  });

  it("missing PLL end: PLL unknown, no total, slowest not named", () => {
    const { end: _e, ...m } = FULL;
    const s = buildSolveSummary(review("r", m), []);
    const pll = s.phases.find((p) => p.id === "pll")!;
    expect(pll.stage.value).toBeNull();
    expect(pll.stage.missing).toEqual(["end"]);
    expect(s.totalSec).toBeNull();
    expect(s.phases.every((p) => p.share === null)).toBe(true);
    expect(s.trailingUnknown).toEqual(["pll"]);
    expect(s.slowest).toEqual({ kind: "unknown", needs: ["end"] });
  });

  it("missing start: cross is a leading unknown", () => {
    const { start: _s, ...m } = FULL;
    const s = buildSolveSummary(review("r", m), []);
    expect(s.leadingUnknown).toEqual(["cross"]);
    expect(s.segments[0]!.phases).toEqual(["f2l"]);
    expect(s.slowest.kind).toBe("unknown");
  });

  it("missing OLL mark merges OLL+PLL; slowest still named when the merged stretch is shorter", () => {
    const { oll: _o, ...m } = FULL; // OLL+PLL = 4.0 s, F2L = 8.0 s
    const s = buildSolveSummary(review("r", m), []);
    expect(s.segments.map((x) => x.phases)).toEqual([["cross"], ["f2l"], ["oll", "pll"]]);
    expect(s.segments[2]!.durationSec).toBeCloseTo(4);
    expect(s.totalSec).toBeCloseTo(14);
    expect(s.slowest).toEqual({ kind: "known", phase: "f2l" });
  });

  it("missing OLL mark with a merged stretch longer than any known phase: slowest unknown", () => {
    const s = buildSolveSummary(review("r", { start: 0, cross: 1, f2l: 4, end: 10 }), []);
    expect(s.slowest).toEqual({ kind: "unknown", needs: ["oll"] });
  });

  it("skipped PLL counts as 0 s and draws nothing", () => {
    const { end: _e, ...m } = FULL;
    const s = buildSolveSummary(review("r", m, { skips: { oll: false, pll: true } }), []);
    const pll = s.phases.find((p) => p.id === "pll")!;
    expect(pll.stage.status).toBe("skipped");
    expect(pll.share).toBe(0);
    expect(s.segments[3]).toMatchObject({ phases: ["pll"], durationSec: 0 });
    expect(s.totalSec).toBeCloseTo(11.5);
    expect(s.slowest).toEqual({ kind: "known", phase: "f2l" });
  });

  it("flags marks out of order instead of drawing negative phases", () => {
    const s = buildSolveSummary(review("r", { start: 5, cross: 3, f2l: 8, oll: 9, end: 10 }), []);
    expect(s.outOfOrder).toBe(true);
    expect(s.slowest.kind).toBe("unknown");
  });

  it("no marks: nothing to draw", () => {
    const s = buildSolveSummary(review("r", {}), []);
    expect(s.segments).toEqual([]);
    expect(s.totalSec).toBeNull();
    expect(s.slowest.kind).toBe("unknown");
  });

  it("marks phases that rely on unchecked suggested marks", () => {
    const s = buildSolveSummary(review("r", FULL, { autoMarks: ["oll"] }), []);
    expect(s.phases.filter((p) => p.fromSuggestion).map((p) => p.id)).toEqual(["oll", "pll"]);
  });

  it("compares with earlier reviews only, of the same kind, leaving skips out", () => {
    const current = review("now", FULL, { createdAt: 5000 });
    const older1 = review("a", { start: 0, cross: 3, f2l: 12, oll: 14, end: 17 }, { createdAt: 1000 }); // cross 3, f2l 9, oll 2, pll 3
    const older2 = review("b", { start: 0, cross: 1, f2l: 8, oll: 10 }, { createdAt: 2000, skips: { oll: false, pll: true } }); // cross 1, f2l 7, oll 2, pll skip
    const later = review("c", { start: 0, cross: 9, f2l: 20, oll: 22, end: 30 }, { createdAt: 9000 });
    const sample = review("d", { start: 0, cross: 9, f2l: 20, oll: 22, end: 30 }, { createdAt: 100, sample: true });
    const all = [current, older1, older2, later, sample];
    expect(earlierReviews(current, all).map((r) => r.id)).toEqual(["a", "b"]);
    const s = buildSolveSummary(current, all);
    const by = Object.fromEntries(s.phases.map((p) => [p.id, p]));
    expect(by.cross!.history).toEqual({ meanSec: 2, count: 2 });
    expect(by.cross!.deltaSec).toBeCloseTo(0);
    expect(by.f2l!.history).toEqual({ meanSec: 8, count: 2 });
    expect(by.pll!.history).toEqual({ meanSec: 3, count: 1 });
    expect(by.pll!.deltaSec).toBeCloseTo(-0.5);
    expect(s.earlierSolves).toBe(2);
  });

  it("no earlier reviews: no history, no delta", () => {
    const s = buildSolveSummary(review("r", FULL), [review("r", FULL)]);
    expect(s.phases.every((p) => p.history === null && p.deltaSec === null)).toBe(true);
    expect(s.earlierSolves).toBe(0);
  });
});

describe("adviseSlowestPhase", () => {
  it("returns nothing when the slowest phase isn't known", () => {
    const { end: _e, ...m } = FULL;
    const r = review("r", m);
    expect(adviseSlowestPhase(buildSolveSummary(r, []), r, NONE)).toBeNull();
  });

  it("F2L: quotes duration, share, rule of thumb and the slowest marked pair", () => {
    const r = review("r", FULL);
    const a = adviseSlowestPhase(buildSolveSummary(r, []), r, NONE)!;
    expect(a.phase).toBe("f2l");
    expect(a.facts[0]).toBe("F2L took 8.00 s, 57% of the 14.00 s solve, the longest phase.");
    expect(a.facts).toContain("No earlier reviewed solve has F2L marked, so there is nothing to compare with yet.");
    expect(a.facts).toContain("That's within the 60% rule of thumb the coach uses for F2L, so being the longest phase is expected.");
    expect(a.facts).toContain("Slowest marked pair: pair 2, 2.50 s (other marked pairs average 1.83 s).");
    expect(a.action).toEqual({ kind: "rewatch", from: "pair1", to: "pair2", label: "Rewatch pair 2" });
  });

  it("F2L without pair marks: asks for pair marks, rewatches all of F2L", () => {
    const r = review("r", { start: 0, cross: 2, f2l: 10, oll: 11.5, end: 14 });
    const a = adviseSlowestPhase(buildSolveSummary(r, []), r, NONE)!;
    expect(a.tip).toMatch(/Mark the F2L pair boundaries/);
    expect(a.action).toMatchObject({ kind: "rewatch", from: "cross", to: "f2l" });
  });

  it("F2L with a single marked pair: no slowest pair claimed, rewatches all of F2L", () => {
    const r = review("r", { start: 0, cross: 2, pair1: 3, f2l: 10, oll: 11.5, end: 14 });
    const a = adviseSlowestPhase(buildSolveSummary(r, []), r, NONE)!;
    expect(a.facts).toContain("Only pair 1 has both its marks (1.00 s); 3 pair times unknown, so the slowest pair can't be named.");
    expect(a.facts.some((f) => f.startsWith("Slowest marked pair"))).toBe(false);
    expect(a.action).toMatchObject({ kind: "rewatch", from: "cross", to: "f2l" });
  });

  it("Cross above the rule of thumb, compared with the earlier average", () => {
    const r = review("r", { start: 0, cross: 6, f2l: 11, oll: 13, end: 16 }, { createdAt: 5000 });
    const older = review("o", { start: 0, cross: 4, f2l: 12, oll: 14, end: 17 }, { createdAt: 1 });
    const a = adviseSlowestPhase(buildSolveSummary(r, [r, older]), r, NONE)!;
    expect(a.phase).toBe("cross");
    expect(a.facts).toContain("That's above the 20% rule of thumb the coach uses for Cross.");
    expect(a.facts).toContain("Your earlier Cross average is 4.00 s over 1 reviewed solve: this one is +2.00 s (+50%).");
    expect(a.action).toMatchObject({ kind: "rewatch", from: "start", to: "cross" });
  });

  it("PLL with an identified case: drill results shown beside, not subtracted", () => {
    const r = review("r", { start: 0, cross: 1, f2l: 4, oll: 5, end: 10 }, { pll: { kind: "case", id: "PLL-Jb" } });
    const att = (ms: number, status: Attempt["status"]): Attempt => ({
      id: `a${ms}`, sessionId: "s", caseId: "PLL-Jb", algorithmId: "x", alg: "R U", moves: 2, setup: null, durationMs: ms, status, timestamp: 1,
    });
    const rec: RecognitionAttempt = { id: "q", sessionId: "s", caseId: "PLL-Jb", answerId: "PLL-Jb", correct: true, durationMs: 1500, timestamp: 1 };
    const a = adviseSlowestPhase(buildSolveSummary(r, []), r, { attempts: [att(2000, "success"), att(3000, "success"), att(9000, "mistake")], recognition: [rec] })!;
    expect(a.phase).toBe("pll");
    expect(a.facts).toContain("Case: Jb perm.");
    expect(a.facts).toContain("Your Jb perm drills: execution 2.50 s mean of 2 clean attempts; recognition 1.50 s mean of 1 correct answer.");
    expect(a.action).toEqual({ kind: "drill", caseId: "PLL-Jb", label: "Drill Jb perm" });
    expect(a.caveat).toMatch(/don't add up to this stage time/);
  });

  it("PLL with an unknown case: asks to identify it", () => {
    const r = review("r", { start: 0, cross: 1, f2l: 4, oll: 5, end: 10 });
    const a = adviseSlowestPhase(buildSolveSummary(r, []), r, NONE)!;
    expect(a.facts).toContain("The PLL case isn't identified.");
    expect(a.action).toMatchObject({ kind: "identify-case" });
  });
});

/* ---------------- Invalid marks (independent review repros) ---------------- */

const noNaN = (x: unknown) => !/NaN|Infinity/.test(JSON.stringify(x, (_k, v) => (typeof v === "number" && !Number.isFinite(v) ? String(v) : v)));

describe("invalid marks", () => {
  it("1a. NaN mark: no durations, shares or slowest claim", () => {
    const r = review("r", { start: 0, cross: NaN, f2l: 10, oll: 11, end: 12 });
    const s = buildSolveSummary(r, []);
    expect(s.invalid).toEqual({ kind: "non-finite", marks: ["cross"] });
    expect(s.outOfOrder).toBe(true);
    expect(s.totalSec).toBeNull();
    expect(s.segments).toEqual([]);
    expect(s.phases.every((p) => p.invalid && p.stage.value === null && p.share === null && p.deltaSec === null)).toBe(true);
    expect(s.slowest.kind).toBe("unknown");
    expect(adviseSlowestPhase(s, r, NONE)).toBeNull();
    expect(adviseSlowest(s, r, NONE)).toEqual([]);
    expect(noNaN(s)).toBe(true);
  });

  it("1b. Infinity end: same", () => {
    const r = review("r", { start: 0, cross: 2, f2l: 10, oll: 11, end: Infinity });
    const s = buildSolveSummary(r, []);
    expect(s.invalid).toEqual({ kind: "non-finite", marks: ["end"] });
    expect(s.totalSec).toBeNull();
    expect(s.phases.every((p) => p.stage.value === null && p.share === null)).toBe(true);
    expect(adviseSlowest(s, r, NONE)).toEqual([]);
    expect(noNaN(s)).toBe(true);
  });

  it("1c. a NaN mark copied by a skip is caught too", () => {
    const s = buildSolveSummary(review("r", { start: 0, cross: 2, f2l: NaN, end: 12 }, { skips: { oll: true, pll: false } }), []);
    expect(s.invalid).toEqual({ kind: "non-finite", marks: ["f2l"] });
  });

  it("2. out-of-order marks: no negative times or shares anywhere", () => {
    const s = buildSolveSummary(review("r", { start: 5, cross: 3, f2l: 8, oll: 9, end: 10 }), []);
    expect(s.invalid).toEqual({ kind: "out-of-order", marks: ["start", "cross"] });
    expect(s.totalSec).toBeNull();
    expect(s.segments).toEqual([]);
    expect(s.phases.every((p) => p.invalid && p.stage.value === null && p.share === null)).toBe(true);
  });

  it("invalid earlier reviews are left out of the comparison", () => {
    const now = review("now", FULL, { createdAt: 5000 });
    const bad = review("bad", { start: 5, cross: 3, f2l: 8, oll: 9, end: 10 }, { createdAt: 1 });
    const nan = review("nan", { start: 0, cross: NaN, f2l: 8, oll: 9, end: 10 }, { createdAt: 2 });
    const s = buildSolveSummary(now, [now, bad, nan]);
    expect(s.phases.every((p) => p.history === null)).toBe(true);
    expect(s.earlierSolves).toBe(0);
  });

  it("3a. pair marks out of order: excluded and flagged, never negative", () => {
    const r = review("r", { start: 0, cross: 2, pair1: 9, pair2: 3, pair3: 9.5, f2l: 10, oll: 11, end: 12 });
    const s = buildSolveSummary(r, []);
    expect(s.invalid).toBeNull();
    expect(s.pairIssues).toEqual(["pair1", "pair2"]);
    expect(s.pairs).toEqual([null, null, null, null]);
    expect(s.pairTicks).toEqual([]);
    const a = adviseSlowestPhase(s, r, NONE)!;
    expect(a.phase).toBe("f2l");
    expect(a.facts.some((f) => f.startsWith("Slowest marked pair") || f.startsWith("Only pair"))).toBe(false);
    expect(a.facts).toContain(
      "Pair marks out of order or outside F2L (F2L pair 1 complete, F2L pair 2 complete), so individual pair times aren't used.",
    );
    expect(a.action).toMatchObject({ kind: "rewatch", from: "cross", to: "f2l" });
    expect(a.facts.join(" ")).not.toMatch(/−|-\d/);
  });

  it("3b. pair marks outside [cross, f2l] or not finite are flagged", () => {
    const before = buildSolveSummary(review("r", { start: 0, cross: 2, pair1: 1, pair2: 5, f2l: 10, oll: 11, end: 12 }), []);
    expect(before.pairIssues).toEqual(["pair1"]);
    const after = buildSolveSummary(review("r", { start: 0, cross: 2, pair3: 10.5, f2l: 10, oll: 11, end: 12 }), []);
    expect(after.pairIssues).toEqual(["pair3"]);
    const onEdge = buildSolveSummary(review("r", { start: 0, cross: 2, pair1: 2, f2l: 10, oll: 11, end: 12 }), []);
    expect(onEdge.pairIssues).toEqual(["pair1"]);
    const nan = buildSolveSummary(review("r", { start: 0, cross: 2, pair2: NaN, f2l: 10, oll: 11, end: 12 }), []);
    expect(nan.pairIssues).toEqual(["pair2"]);
    expect(nan.pairs).toEqual([null, null, null, null]);
    const fine = buildSolveSummary(review("r", FULL), []);
    expect(fine.pairIssues).toEqual([]);
  });

  it("4. earlier average of 0 s: no percent change (no Infinity)", () => {
    const now = review("now", { start: 0, cross: 5, f2l: 6, oll: 7, end: 8 }, { createdAt: 5000 });
    const old = review("old", { start: 0, cross: 0, f2l: 5, oll: 6, end: 8 }, { createdAt: 1 });
    const a = adviseSlowestPhase(buildSolveSummary(now, [now, old]), now, NONE)!;
    expect(a.phase).toBe("cross");
    expect(a.facts).toContain("Your earlier Cross average is 0.00 s over 1 reviewed solve: this one is +5.00 s.");
    expect(a.facts.join(" ")).not.toMatch(/Infinity|NaN/);
  });

  it("5a. all-zero marks: no phase is slowest, and nothing is unknown", () => {
    const r = review("r", { start: 0, cross: 0, f2l: 0, oll: 0, end: 0 });
    const s = buildSolveSummary(r, []);
    expect(s.slowest).toEqual({ kind: "none" });
    expect(s.phases.every((p) => p.share === null)).toBe(true);
    expect(adviseSlowest(s, r, NONE)).toEqual([]);
  });

  it("5b. zero-length known phases with unknown ones: still honestly unknown", () => {
    const s = buildSolveSummary(review("r", { start: 0, cross: 0 }), []);
    expect(s.slowest).toEqual({ kind: "unknown", needs: ["f2l", "oll", "end"] });
  });

  it("5c. exact tie: joint slowest, advice for each tied phase", () => {
    const r = review("r", { start: 0, cross: 3, f2l: 6, oll: 7, end: 8 });
    const s = buildSolveSummary(r, []);
    expect(s.slowest).toEqual({ kind: "tie", phases: ["cross", "f2l"] });
    expect(adviseSlowestPhase(s, r, NONE)).toBeNull();
    const advice = adviseSlowest(s, r, NONE);
    expect(advice.map((a) => a.phase)).toEqual(["cross", "f2l"]);
    expect(advice[0]!.facts[0]).toBe("Cross took 3.00 s, 38% of the 8.00 s solve, joint longest with F2L.");
    expect(advice[1]!.facts[0]).toBe("F2L took 3.00 s, 38% of the 8.00 s solve, joint longest with Cross.");
  });

  it("5d. times equal at display precision count as a tie", () => {
    const s = buildSolveSummary(review("r", { start: 0, cross: 3.001, f2l: 6, oll: 7, end: 8 }), []);
    expect(s.slowest).toEqual({ kind: "tie", phases: ["cross", "f2l"] });
  });

  it("5e. an unsplit stretch as long as the slowest phase could hide a tie: not named", () => {
    const s = buildSolveSummary(review("r", { start: 0, cross: 1, f2l: 4, end: 7 }), []); // OLL+PLL = 3 = F2L
    expect(s.slowest).toEqual({ kind: "unknown", needs: ["oll"] });
  });
});
