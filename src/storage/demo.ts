import type { StickerColor } from "../cube/colors";
import { algorithmKey, moveCount } from "../training/algorithms";
import { getCase } from "../training/cases";
import { emptyData, type AppData, type Attempt, type PracticeSession, type RecognitionAttempt, type SolveReview } from "./model";

/**
 * Sample records for "Try demo data". They are stored under a separate key,
 * flagged `sample: true`, and have no video attached. Timings are invented
 * sample values, not measurements.
 */
export function buildDemoData(now = Date.now()): AppData {
  const day = 24 * 60 * 60 * 1000;
  const review = (
    id: string,
    daysAgo: number,
    markers: SolveReview["markers"],
    oll: SolveReview["oll"],
    pll: SolveReview["pll"],
    scramble?: string,
  ): SolveReview => ({
    id,
    createdAt: now - daysAgo * day,
    updatedAt: now - daysAgo * day,
    video: null,
    markers,
    skips: { oll: false, pll: false },
    oll,
    pll,
    confirmedAt: now - daysAgo * day,
    sample: true,
    ...(scramble ? { scramble } : {}),
  });
  const reviews: SolveReview[] = [
    review("demo-review-1", 6, { start: 1.2, cross: 4.1, pair1: 7.0, f2l: 17.9, oll: 21.0, end: 24.6 }, { kind: "case", id: "OLL-27" }, { kind: "case", id: "PLL-T" }, "D2 F2 U' B2 R2 U F2 D' L2 U2 R' B' D' F' L' U F2 R' B U'"),
    review("demo-review-2", 3, { start: 0.8, cross: 3.3, pair1: 6.1, pair2: 9.2, pair3: 12.0, f2l: 14.6, oll: 17.4, end: 21.1 }, { kind: "case", id: "OLL-45" }, { kind: "unknown" }),
    review("demo-review-3", 1, { start: 1.0, cross: 3.6, pair1: 6.2, pair2: 8.9, pair3: 11.9, f2l: 14.2, oll: 17.1, end: 20.6 }, { kind: "unknown" }, { kind: "case", id: "PLL-Jb" }),
  ];
  const sessions: PracticeSession[] = [
    { id: "demo-session-1", startedAt: now - 5 * day, origin: { kind: "manual" }, caseIds: ["PLL-T", "PLL-Jb", "PLL-Ua"], mode: "timed" },
    { id: "demo-session-2", startedAt: now - 4 * day, origin: { kind: "manual" }, caseIds: ["OLL-27", "OLL-26", "OLL-45"], mode: "timed" },
    { id: "demo-session-3", startedAt: now - 2 * day, origin: { kind: "manual" }, caseIds: ["PLL-T", "PLL-Jb", "PLL-Ua", "PLL-Ub"], mode: "recognition" },
  ];
  let i = 0;
  const mk = (sessionId: string, t0: number, caseId: string, ms: number, status: Attempt["status"]): Attempt => {
    const alg = getCase(caseId)!.algs[0]!;
    i++;
    return {
      id: `demo-attempt-${i}`,
      sessionId,
      caseId,
      algorithmId: algorithmKey(alg),
      alg,
      moves: moveCount(alg),
      setup: null,
      durationMs: ms,
      status,
      timestamp: t0 + i * 40_000,
    };
  };
  const s1 = now - 5 * day;
  const s2 = now - 4 * day;
  const attempts: Attempt[] = [
    mk("demo-session-1", s1, "PLL-T", 2310, "success"),
    mk("demo-session-1", s1, "PLL-Jb", 2980, "mistake"),
    mk("demo-session-1", s1, "PLL-Ua", 1890, "success"),
    mk("demo-session-1", s1, "PLL-Jb", 2650, "success"),
    mk("demo-session-1", s1, "PLL-T", 2120, "success"),
    mk("demo-session-1", s1, "PLL-Jb", 3120, "mistake"),
    mk("demo-session-1", s1, "PLL-Ua", 2040, "success"),
    mk("demo-session-1", s1, "PLL-T", 2260, "success"),
    mk("demo-session-2", s2, "OLL-27", 1420, "success"),
    mk("demo-session-2", s2, "OLL-45", 1180, "success"),
    mk("demo-session-2", s2, "OLL-26", 1710, "success"),
    mk("demo-session-2", s2, "OLL-27", 1350, "success"),
    mk("demo-session-2", s2, "OLL-26", 1980, "mistake"),
    mk("demo-session-2", s2, "OLL-45", 1090, "success"),
  ];
  const s3 = now - 2 * day;
  // Half of the recognition answers were colour neutral (white on top).
  const rec = (n: number, caseId: string, answerId: string, ms: number, top: StickerColor = "yellow", front: StickerColor = "green"): RecognitionAttempt => ({
    id: `demo-recognition-${n}`,
    sessionId: "demo-session-3",
    caseId,
    answerId,
    correct: caseId === answerId,
    durationMs: ms,
    timestamp: s3 + n * 15_000,
    top,
    front,
  });
  const recognition: RecognitionAttempt[] = [
    rec(1, "PLL-T", "PLL-T", 1240),
    rec(2, "PLL-Jb", "PLL-T", 1870, "white", "red"),
    rec(3, "PLL-Ua", "PLL-Ua", 1510),
    rec(4, "PLL-Ub", "PLL-Ua", 2050, "white", "blue"),
    rec(5, "PLL-Jb", "PLL-Jb", 1630),
    rec(6, "PLL-Ub", "PLL-Ub", 1720, "white", "orange"),
  ];
  return {
    ...emptyData(),
    reviews,
    sessions,
    attempts,
    recognition,
    statuses: { "PLL-T": "finished", "PLL-Jb": "learning", "PLL-Ua": "learning", "OLL-27": "finished", "OLL-26": "learning", "OLL-45": "finished" },
    activeReviewId: "demo-review-3",
  };
}
