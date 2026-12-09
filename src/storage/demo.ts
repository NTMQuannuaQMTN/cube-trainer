import { emptyData, type AppData, type Attempt, type PracticeSession, type SolveReview } from "./model";

/**
 * Sample records for "Try demo data". They are stored under a separate key,
 * flagged `sample: true`, and have no video attached. Timings are invented
 * sample values, not measurements.
 */
export function buildDemoData(now = Date.now()): AppData {
  const day = 24 * 60 * 60 * 1000;
  const review = (id: string, daysAgo: number, markers: SolveReview["markers"], pll: SolveReview["pll"]): SolveReview => ({
    id,
    createdAt: now - daysAgo * day,
    updatedAt: now - daysAgo * day,
    video: null,
    markers,
    skips: { oll: false, pll: false },
    pll,
    confirmedAt: now - daysAgo * day,
    sample: true,
  });
  const reviews: SolveReview[] = [
    review("demo-review-1", 6, { start: 1.2, cross: 4.1, pair1: 7.0, f2l: 17.9, oll: 21.0, end: 24.6 }, { kind: "case", name: "T" }),
    review("demo-review-2", 3, { start: 0.8, cross: 3.3, pair1: 6.1, pair2: 9.2, pair3: 12.0, f2l: 14.6, oll: 17.4, end: 21.1 }, { kind: "unknown" }),
    review("demo-review-3", 1, { start: 1.0, cross: 3.6, pair1: 6.2, pair2: 8.9, pair3: 11.9, f2l: 14.2, oll: 17.1, end: 20.6 }, { kind: "case", name: "Jb" }),
  ];
  const sessions: PracticeSession[] = [
    { id: "demo-session-1", startedAt: now - 5 * day, origin: { kind: "manual" }, caseIds: ["T", "Jb", "Ua"] },
  ];
  const t0 = now - 5 * day;
  const mk = (i: number, caseId: string, algorithmId: string, ms: number, status: Attempt["status"]): Attempt => ({
    id: `demo-attempt-${i}`,
    sessionId: "demo-session-1",
    caseId,
    algorithmId,
    durationMs: ms,
    status,
    timestamp: t0 + i * 40_000,
  });
  const attempts: Attempt[] = [
    mk(1, "T", "pll-t-1", 2310, "success"),
    mk(2, "Jb", "pll-jb-1", 2980, "mistake"),
    mk(3, "Ua", "pll-ua-1", 1890, "success"),
    mk(4, "Jb", "pll-jb-1", 2650, "success"),
    mk(5, "T", "pll-t-1", 2120, "success"),
    mk(6, "Jb", "pll-jb-1", 3120, "mistake"),
    mk(7, "Ua", "pll-ua-1", 2040, "success"),
    mk(8, "T", "pll-t-1", 2260, "success"),
  ];
  return { ...emptyData(), reviews, sessions, attempts, activeReviewId: "demo-review-3" };
}
