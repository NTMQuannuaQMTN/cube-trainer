import { describe, expect, it } from "vitest";
import { analyseCase, analyseSet, averageOf, byAlgorithm, tpsOf } from "../../src/coach/stats";
import type { Attempt, RecognitionAttempt, SolveReview } from "../../src/storage/model";
import { algorithmKey, checkSolves, evaluateAlg, metrics, normalizeAlg, tryParse } from "../../src/training/algorithms";
import { getCase } from "../../src/training/cases";

const T = getCase("PLL-T")!;
const SUNE = getCase("OLL-27")!;

describe("move metrics", () => {
  it("counts moves in the usual metrics", () => {
    expect(metrics("R U R' U'")).toMatchObject({ stm: 4, htm: 4, qtm: 4, etm: 4, rotations: 0 });
    expect(metrics("R2 U2")).toMatchObject({ stm: 2, htm: 2, qtm: 4 });
    expect(metrics("M2 U M2 U2 M2 U M2")).toMatchObject({ stm: 7, htm: 11, qtm: 20 });
    expect(metrics("y R U R' y'")).toMatchObject({ stm: 3, etm: 5, rotations: 2 });
    expect(metrics("R U B D")).toMatchObject({ awkward: 2, moveSet: ["B", "D", "R", "U"] });
  });

  it("execution cost prefers R/U turns over B moves and rotations", () => {
    expect(metrics("R U R' U'").cost).toBeLessThan(metrics("B U B' U'").cost);
    expect(metrics("R U R'").cost).toBeLessThan(metrics("y R U R'").cost);
  });

  it("canonical spelling and algorithm identity ignore AUFs and notation variants", () => {
    expect(normalizeAlg("(R U2' R') Rw")).toBe("R U2 R' r");
    expect(algorithmKey("U R U R' U R U2 R' U'")).toBe(algorithmKey("R U R' U R U2 R'"));
    expect(algorithmKey("R U R'")).not.toBe(algorithmKey("R U' R'"));
  });

  it("explains unreadable input", () => {
    expect(tryParse("")).toMatchObject({ ok: false, message: "Enter an algorithm." });
    expect(tryParse("R Q")).toMatchObject({ ok: false });
    expect((tryParse("R Q") as { message: string }).message).toMatch(/standard notation/);
    expect(tryParse("R U ".repeat(40))).toMatchObject({ ok: false });
    expect(tryParse("R U R'")).toMatchObject({ ok: true });
  });
});

describe("checking a user's own algorithm", () => {
  it("accepts every listed algorithm, with no adjustment needed for the main one", () => {
    expect(checkSolves(T, T.algs[0]!)).toMatchObject({ solves: true, preAuf: "", postAuf: "" });
    for (const c of [getCase("PLL-Jb")!, getCase("PLL-Ua")!, getCase("OLL-21")!]) for (const a of c.algs) expect(checkSolves(c, a).solves).toBe(true);
  });

  it("accepts a valid alternative written from another angle and says which turn it needs first", () => {
    // Antisune-style Sune from the back: y' R' U2 R U R' U R solves Sune (rotation handled).
    expect(checkSolves(SUNE, "y' R' U2 R U R' U R").solves).toBe(true);
    // The main Sune preceded by U2: still solves the case, noting the pre-turn.
    const r = checkSolves(SUNE, "U2 R U R' U R U2 R'");
    expect(r.solves).toBe(true);
    expect(r.preAuf).toBe("U2");
  });

  it("reports what a wrong algorithm does instead", () => {
    expect(checkSolves(T, getCase("PLL-Jb")!.algs[0]!)).toMatchObject({ solves: false, problem: expect.stringMatching(/solves Jb perm, not T perm/) });
    expect(checkSolves(SUNE, "R U2 R' U' R U' R'")).toMatchObject({ solves: false, problem: expect.stringMatching(/Antisune/) });
    expect(checkSolves(T, "R U R'")).toMatchObject({ solves: false, problem: expect.stringMatching(/first two layers/) });
    // A lone M equals R L' plus a rotation: after re-orienting, the outer layers are disturbed.
    expect(checkSolves(T, "M")).toMatchObject({ solves: false, problem: expect.stringMatching(/first two layers/) });
  });

  it("compares a valid algorithm with the main one", () => {
    const ev = evaluateAlg(getCase("PLL-Jb")!, "R U2 R' U' R U2 L' U R' U' L");
    expect(ev.check.solves).toBe(true);
    expect(ev.verdict).not.toBeNull();
    expect(ev.points.join(" ")).toMatch(/shorter than the reference: 11 vs 13/);
    expect(ev.sameAs).toBe("R U2 R' U' R U2 L' U R' U' L"); // already listed as an alternative
  });

  it("flags an algorithm with awkward moves as likely slower", () => {
    // Sune conjugated by a B turn and a rotation: valid, but much costlier.
    const ev = evaluateAlg(SUNE, "y B U B' U B U2 B' y'");
    expect(ev.check.solves).toBe(true);
    expect(ev.verdict).toBe("slower");
    expect(ev.points.join(" ")).toMatch(/B\/D\/S\/E-type/);
  });

  it("gives no verdict for an algorithm that doesn't solve the case", () => {
    const ev = evaluateAlg(T, "R U R' U'");
    expect(ev.check.solves).toBe(false);
    expect(ev.verdict).toBeNull();
    expect(ev.points).toEqual([]);
  });
});

describe("training analysis", () => {
  let n = 0;
  const att = (caseId: string, ms: number, status: Attempt["status"] = "success", moves = 14, algorithmId = "a"): Attempt => ({
    id: `x${++n}`, sessionId: "s", caseId, algorithmId, alg: "R", moves, setup: null, durationMs: ms, status, timestamp: n,
  });

  it("TPS is moves ÷ seconds", () => {
    expect(tpsOf({ moves: 14, durationMs: 2000 })).toBe(7);
  });

  it("average of n drops the best and worst of the last n", () => {
    expect(averageOf([1, 2, 3, 4], 5)).toBeNull();
    expect(averageOf([9, 1, 2, 3, 100], 5)).toBe((2 + 3 + 9) / 3);
    expect(averageOf([50, 1, 2, 3, 4, 5], 5)).toBe(3);
  });

  it("summarises a case across drills, recognition and reviewed solves", () => {
    const attempts = [att("PLL-T", 2000), att("PLL-T", 3000, "mistake"), att("PLL-T", 2800), att("PLL-Jb", 9999)];
    const recognition: RecognitionAttempt[] = [
      { id: "r1", sessionId: "s", caseId: "PLL-T", answerId: "PLL-T", correct: true, durationMs: 1200, timestamp: 1 },
      { id: "r2", sessionId: "s", caseId: "PLL-T", answerId: "PLL-Jb", correct: false, durationMs: 2500, timestamp: 2 },
    ];
    const review = (id: string, pllId: string): SolveReview => ({
      id, createdAt: 1, updatedAt: 1, video: null, markers: { start: 0, cross: 2, f2l: 10, oll: 12, end: 15.5 }, skips: { oll: false, pll: false },
      oll: { kind: "unknown" }, pll: { kind: "case", id: pllId }, confirmedAt: 1, sample: false,
    });
    const a = analyseCase("PLL-T", { attempts, recognition, reviews: [review("v1", "PLL-T"), review("v2", "PLL-Jb")] });
    expect(a).toMatchObject({ attempts: 3, successes: 2, mistakes: 1, bestMs: 2000, meanMs: 2400, ao5Ms: null });
    expect(a.successRate).toBeCloseTo(2 / 3);
    expect(a.tps).toBeCloseTo((7 + 14 / 2.8) / 2);
    expect(a.bestTps).toBe(7);
    expect(a.recognition).toEqual({ answers: 2, correct: 1, meanMs: 1200 });
    expect(a.solves).toEqual({ seen: 1, stageMeanSec: 3.5 });
  });

  it("reports a trend only with 10 clean attempts", () => {
    const nine = Array.from({ length: 9 }, () => att("PLL-H", 2000));
    expect(analyseCase("PLL-H", { attempts: nine, recognition: [], reviews: [] }).trendPct).toBeNull();
    const ten = [...Array.from({ length: 5 }, () => att("PLL-Z", 2000)), ...Array.from({ length: 5 }, () => att("PLL-Z", 1800))];
    expect(analyseCase("PLL-Z", { attempts: ten, recognition: [], reviews: [] }).trendPct).toBe(-10);
  });

  it("groups by case type and names the slowest case in each group", () => {
    const groups = analyseSet("PLL", { attempts: [att("PLL-Ua", 1500), att("PLL-H", 2500), att("PLL-T", 2000)], recognition: [], reviews: [] });
    expect(groups.map((g) => g.group.id)).toEqual(["pll-edges", "pll-corners", "pll-adjacent", "pll-g", "pll-diagonal"]);
    const edges = groups[0]!;
    expect(edges).toMatchObject({ casesTotal: 4, casesPractised: 2, attempts: 2, meanMs: 2000 });
    expect(edges.slowest?.caseId).toBe("PLL-H");
    expect(groups[1]).toMatchObject({ attempts: 0, meanMs: null, slowest: null });
  });

  it("keeps algorithms apart when comparing them", () => {
    const list = [att("PLL-Jb", 2000, "success", 13, "main"), att("PLL-Jb", 1800, "success", 11, "alt"), att("PLL-Jb", 2000, "mistake", 11, "alt")];
    const by = byAlgorithm("PLL-Jb", list);
    expect(by.find((b) => b.algorithmId === "alt")).toMatchObject({ attempts: 2, successRate: 0.5, meanMs: 1800 });
    expect(by.find((b) => b.algorithmId === "main")).toMatchObject({ attempts: 1, meanMs: 2000 });
  });
});
