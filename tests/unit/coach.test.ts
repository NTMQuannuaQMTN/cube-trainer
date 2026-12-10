import { describe, expect, it } from "vitest";
import { recommend, RULES } from "../../src/coach/rules";
import type { Attempt, SolveReview } from "../../src/storage/model";

const DAY = 86_400_000;
const T0 = 1_800_000_000_000;

function review(over: Partial<SolveReview> & { id: string }): SolveReview {
  return {
    createdAt: T0,
    updatedAt: T0,
    video: { name: "solve.mp4", size: 1, lastModified: 1, type: "video/mp4", durationSec: 30 },
    markers: { start: 1, cross: 3.5, f2l: 13, oll: 15.5, end: 18 },
    skips: { oll: false, pll: false },
    oll: { kind: "unknown" },
    pll: { kind: "case", id: "PLL-Jb" },
    confirmedAt: T0,
    sample: false,
    ...over,
  };
}

let n = 0;
function attempt(caseId: string, ms: number, status: Attempt["status"], t = T0 + DAY + n * 1000): Attempt {
  n++;
  return { id: `a${n}`, sessionId: "s1", caseId: `PLL-${caseId}`, algorithmId: `alg-${caseId}`, alg: "R", moves: 10, setup: null, durationMs: ms, status, timestamp: t };
}

const primary = (reviews: SolveReview[], attempts: Attempt[] = []) => recommend(reviews, attempts).recommendations[0]!;

describe("rule-based coaching", () => {
  it("with no data, asks for a solve review and claims nothing", () => {
    const r = primary([]);
    expect(r.ruleId).toBe("start-with-a-solve");
    expect(r.confidence).toBe("insufficient");
    expect(r.observations).toEqual([]);
    expect(r.sampleCount).toBe(0);
  });

  it("missing boundaries lead to completing the review, not invented measurements", () => {
    const r = primary([review({ id: "r1", markers: { start: 1, cross: 3 } })]);
    expect(r.ruleId).toBe("complete-review");
    expect(r.action).toEqual({ kind: "complete-review", reviewId: "r1", label: expect.any(String) });
    expect(r.observations.map((o) => o.text).join(" ")).toMatch(/Still needed: F2L pair 4 complete \(F2L complete\), OLL complete, Solve complete/);
    expect(JSON.stringify(r)).not.toMatch(/\d+\.\d+ s/); // no durations quoted
  });

  it("a manually identified PLL case in a single solve opens that drill, tentatively", () => {
    const r = primary([review({ id: "r1" })]);
    expect(r.ruleId).toBe("practise-solve-case");
    expect(r.action).toMatchObject({ kind: "drill", caseIds: ["PLL-Jb"] });
    expect(r.confidence).toBe("tentative");
    expect(r.sampleCount).toBe(1);
    expect(r.observations[0]).toMatchObject({ ref: { kind: "review", reviewId: "r1" } });
    expect(r.observations[0]!.text).toContain("2.50 s"); // PLL stage = 18 − 15.5
    expect(r.caveat).toMatch(/not a diagnosis/);
    expect(r.caveat).toMatch(/does not separate/); // no recognition-time inference
  });

  it("an Unknown PLL case suggests rewatching the PLL interval", () => {
    const r = primary([review({ id: "r1", pll: { kind: "unknown" } })]);
    expect(r.ruleId).toBe("identify-pll");
    expect(r.action).toMatchObject({ kind: "review-interval", from: "oll", to: "end" });
  });

  it("every PLL case now has a drill (e.g. Aa)", () => {
    const r = primary([review({ id: "r1", pll: { kind: "case", id: "PLL-Aa" } })]);
    expect(r.action).toMatchObject({ kind: "drill", caseIds: ["PLL-Aa"] });
  });

  it("an identified OLL case is suggested too, below the PLL case of the same solve", () => {
    const res = recommend([review({ id: "r1", oll: { kind: "case", id: "OLL-27" } })], []);
    const drills = res.recommendations.filter((r) => r.ruleId === "practise-solve-case");
    expect(drills.map((d) => d.action)).toEqual([
      expect.objectContaining({ caseIds: ["PLL-Jb"] }),
      expect.objectContaining({ caseIds: ["OLL-27"] }),
    ]);
    expect(drills[1]!.observations[0]!.text).toContain("OLL stage 2.50 s"); // 15.5 − 13
  });

  it("no OLL drill is suggested when the OLL stage was skipped", () => {
    const r = review({ id: "r1", oll: { kind: "case", id: "OLL-27" }, skips: { oll: true, pll: false }, markers: { start: 1, cross: 3.5, f2l: 13, end: 18 } });
    const res = recommend([r], []);
    expect(res.recommendations.some((x) => x.action.kind === "drill" && x.action.caseIds[0] === "OLL-27")).toBe(false);
  });

  it("a slow F2L in one solve links to the video interval instead of forcing PLL practice", () => {
    const slowF2l = review({ id: "r1", markers: { start: 0, cross: 2, pair1: 5, pair2: 11, f2l: 16, oll: 18, end: 20 } });
    const res = recommend([slowF2l], []);
    const r = res.recommendations[0]!;
    expect(r.ruleId).toBe("phase-share");
    expect(r.confidence).toBe("tentative");
    // Slowest marked pair is pair 2 (5 → 11); pair 3/4 unknown because pair3 isn't marked.
    expect(r.action).toMatchObject({ kind: "review-interval", reviewId: "r1", from: "pair1", to: "pair2" });
    expect(r.observations.map((o) => o.text).join(" ")).toMatch(/2 pair time\(s\) unknown/);
    // The PLL drill is still available as a lower-priority option.
    expect(res.recommendations.some((x) => x.ruleId === "practise-solve-case")).toBe(true);
  });

  it("a pattern across several solves raises confidence", () => {
    const m = { start: 0, cross: 2, f2l: 16, oll: 18, end: 20 };
    const r = primary([review({ id: "r1", markers: m }), review({ id: "r2", markers: m, createdAt: T0 + DAY })]);
    expect(r.ruleId).toBe("phase-share");
    expect(r.confidence).toBe("moderate");
    expect(r.observations.filter((o) => o.ref.kind === "review")).toHaveLength(3); // 2 solves + pair note
  });

  it("repeated self-reported mistakes prioritise a case, with the attempts cited", () => {
    const attempts = [attempt("T", 2000, "success"), attempt("T", 2600, "mistake"), attempt("T", 2400, "mistake"), attempt("T", 2100, "success")];
    const r = primary([review({ id: "r1" })], attempts);
    expect(r.ruleId).toBe("repeated-mistakes");
    expect(r.action).toMatchObject({ kind: "drill", caseIds: ["PLL-T"] });
    expect(r.sampleCount).toBe(4);
    expect(r.observations[0]!.ref).toEqual({ kind: "attempts", attemptIds: attempts.map((a) => a.id) });
    expect(r.caveat).toMatch(/self-reported/);
  });

  it("one mistake is not enough to prioritise a case", () => {
    const res = recommend([], [attempt("T", 2000, "mistake"), attempt("T", 2000, "success")]);
    expect(res.recommendations.some((r) => r.ruleId === "repeated-mistakes")).toBe(false);
  });

  it("consistency needs enough comparable successful attempts and never blames the algorithm", () => {
    const few = Array.from({ length: RULES.consistency.minSuccesses - 1 }, (_, i) => attempt("H", i % 2 ? 1500 : 4000, "success"));
    expect(recommend([], few).recommendations.some((r) => r.ruleId === "consistency")).toBe(false);
    const enough = [...few, attempt("H", 4200, "success")];
    const r = recommend([], enough).recommendations.find((x) => x.ruleId === "consistency")!;
    expect(r.sampleCount).toBe(5);
    expect(r.explanation).toMatch(/doesn't mean the algorithm is wrong/);
    expect(r.caveat).toMatch(/aren't comparable/);
  });

  it("one slow attempt among steady ones does not trigger the consistency rule", () => {
    const steady = [1800, 1850, 1900, 1820, 1880, 1870, 1840, 1860, 1830, 2600].map((ms) => attempt("Z", ms, "success"));
    expect(recommend([], steady).recommendations.some((r) => r.ruleId === "consistency")).toBe(false);
  });

  it("after enough practice, reminds the user to review another full solve without promising causation", () => {
    const attempts = Array.from({ length: RULES.recordAnotherAfter }, () => attempt("Ua", 1900, "success"));
    const res = recommend([review({ id: "r1", pll: { kind: "case", id: "PLL-Ua" } })], attempts);
    const ra = res.recommendations.find((r) => r.ruleId === "record-another-solve")!;
    expect(ra.action.kind).toBe("record-solve");
    expect(ra.explanation).toMatch(/can't show that practice caused/);
    // The already-practised PLL suggestion drops below the reminder.
    expect(res.recommendations[0]!.ruleId).toBe("record-another-solve");
  });

  it("only uses the latest review for single-solve suggestions", () => {
    const old = review({ id: "old", pll: { kind: "case", id: "PLL-T" }, createdAt: T0 - DAY });
    const r = primary([old, review({ id: "new", pll: { kind: "case", id: "PLL-Z" } })]);
    expect(r.action).toMatchObject({ kind: "drill", caseIds: ["PLL-Z"] });
  });

  it("every observation references a stored record", () => {
    const reviews = [review({ id: "r1" }), review({ id: "r2", createdAt: T0 + 10, pll: { kind: "unknown" } })];
    const attempts = [attempt("Jb", 2000, "mistake"), attempt("Jb", 2100, "mistake"), attempt("Jb", 2000, "success")];
    const ids = new Set([...reviews.map((r) => r.id), ...attempts.map((a) => a.id)]);
    for (const rec of recommend(reviews, attempts).recommendations) {
      for (const o of rec.observations) {
        const refs = o.ref.kind === "review" ? [o.ref.reviewId] : o.ref.attemptIds;
        expect(refs.length).toBeGreaterThan(0);
        for (const id of refs) expect(ids.has(id)).toBe(true);
      }
    }
  });
});
