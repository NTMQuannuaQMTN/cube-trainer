import { HOME_ORIENTATION, STICKER_COLORS, type StickerColor } from "../cube/colors";
import { computeBreakdown } from "../review/markers";
import type { Attempt, RecognitionAttempt, SolveReview } from "../storage/model";
import { casesByGroup, getCase, type CaseGroupDef, type CaseSet } from "../training/cases";

export function median(xs: readonly number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

export const mean = (xs: readonly number[]): number | null => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);

/**
 * Average of the last n values with the best and worst dropped (the usual
 * "ao5"/"ao12" convention), over successful attempts only. null if fewer than n.
 */
export function averageOf(values: readonly number[], n: number): number | null {
  if (values.length < n) return null;
  const last = [...values.slice(-n)].sort((a, b) => a - b).slice(1, -1);
  return mean(last);
}

/** Turns per second for one attempt: algorithm moves (STM) ÷ seconds. */
export const tpsOf = (a: Pick<Attempt, "moves" | "durationMs">) => (a.durationMs > 0 ? a.moves / (a.durationMs / 1000) : 0);

export interface CaseStats {
  caseId: string;
  algorithmId: string;
  total: number;
  successes: number;
  mistakes: number;
  bestMs: number | null;
  medianMs: number | null;
  slowestMs: number | null;
  /** Mean of the last 5 successful attempts, only when there are at least 5. */
  meanOfLast5Ms: number | null;
}

/** Group attempts by case + algorithm so only comparable attempts are summarised together. */
export function caseStats(attempts: readonly Attempt[]): CaseStats[] {
  const groups = new Map<string, Attempt[]>();
  for (const a of attempts) {
    const k = `${a.caseId}\u0000${a.algorithmId}`;
    groups.set(k, [...(groups.get(k) ?? []), a]);
  }
  return [...groups.values()].map((list) => {
    const sorted = [...list].sort((a, b) => a.timestamp - b.timestamp);
    const ok = sorted.filter((a) => a.status === "success").map((a) => a.durationMs);
    const last5 = ok.slice(-5);
    return {
      caseId: sorted[0]!.caseId,
      algorithmId: sorted[0]!.algorithmId,
      total: sorted.length,
      successes: ok.length,
      mistakes: sorted.length - ok.length,
      bestMs: ok.length ? Math.min(...ok) : null,
      medianMs: median(ok),
      slowestMs: ok.length ? Math.max(...ok) : null,
      meanOfLast5Ms: last5.length === 5 ? last5.reduce((s, x) => s + x, 0) / 5 : null,
    };
  });
}

/* ---------------- Per-case analysis across drills, recognition and solves ---------------- */

export interface CaseAnalysis {
  caseId: string;
  attempts: number;
  successes: number;
  mistakes: number;
  successRate: number | null;
  bestMs: number | null;
  meanMs: number | null;
  ao5Ms: number | null;
  ao12Ms: number | null;
  /** Mean TPS over successful attempts (each with its own algorithm's move count). */
  tps: number | null;
  bestTps: number | null;
  /** Mean of the last 5 successes vs the 5 before, as a % change (negative = faster). Needs 10 successes. */
  trendPct: number | null;
  algorithmsUsed: number;
  lastAt: number | null;
  recognition: { answers: number; correct: number; meanMs: number | null };
  /** From reviewed solves where the user identified this case. */
  solves: { seen: number; stageMeanSec: number | null };
}

export interface AnalysisInput {
  attempts: readonly Attempt[];
  recognition: readonly RecognitionAttempt[];
  reviews: readonly SolveReview[];
}

export function analyseCase(caseId: string, input: AnalysisInput): CaseAnalysis {
  const list = input.attempts.filter((a) => a.caseId === caseId).sort((a, b) => a.timestamp - b.timestamp);
  const ok = list.filter((a) => a.status === "success");
  const times = ok.map((a) => a.durationMs);
  const tps = ok.map(tpsOf);
  let trendPct: number | null = null;
  if (times.length >= 10) {
    const recent = mean(times.slice(-5))!;
    const before = mean(times.slice(-10, -5))!;
    trendPct = Math.round(((recent - before) / before) * 100);
  }
  const rec = input.recognition.filter((r) => r.caseId === caseId);
  const recOk = rec.filter((r) => r.correct).map((r) => r.durationMs);
  const stageTimes: number[] = [];
  let seen = 0;
  for (const r of input.reviews) {
    const set = caseId.startsWith("OLL-") ? "oll" : "pll";
    const label = r[set];
    if (label.kind !== "case" || label.id !== caseId) continue;
    seen++;
    const stage = computeBreakdown(r.markers, r.skips)[set];
    if (stage.value !== null) stageTimes.push(stage.value);
  }
  return {
    caseId,
    attempts: list.length,
    successes: ok.length,
    mistakes: list.length - ok.length,
    successRate: list.length ? ok.length / list.length : null,
    bestMs: times.length ? Math.min(...times) : null,
    meanMs: mean(times),
    ao5Ms: averageOf(times, 5),
    ao12Ms: averageOf(times, 12),
    tps: mean(tps),
    bestTps: tps.length ? Math.max(...tps) : null,
    trendPct,
    algorithmsUsed: new Set(list.map((a) => a.algorithmId)).size,
    lastAt: list.length ? list[list.length - 1]!.timestamp : rec.length ? Math.max(...rec.map((r) => r.timestamp)) : null,
    recognition: { answers: rec.length, correct: recOk.length, meanMs: mean(recOk) },
    solves: { seen, stageMeanSec: mean(stageTimes) },
  };
}

export interface GroupAnalysis {
  group: CaseGroupDef;
  cases: CaseAnalysis[];
  casesTotal: number;
  casesPractised: number;
  attempts: number;
  successRate: number | null;
  /** Mean over all successful attempts in the group. */
  meanMs: number | null;
  tps: number | null;
  recognitionMeanMs: number | null;
  slowest: CaseAnalysis | null;
}

export function analyseSet(set: CaseSet, input: AnalysisInput): GroupAnalysis[] {
  return casesByGroup(set).map(({ group, cases }) => {
    const ca = cases.map((c) => analyseCase(c.id, input));
    const ids = new Set(cases.map((c) => c.id));
    const attempts = input.attempts.filter((a) => ids.has(a.caseId));
    const ok = attempts.filter((a) => a.status === "success");
    const rec = input.recognition.filter((r) => ids.has(r.caseId) && r.correct);
    const withMean = ca.filter((c) => c.meanMs !== null);
    return {
      group,
      cases: ca,
      casesTotal: cases.length,
      casesPractised: ca.filter((c) => c.attempts > 0).length,
      attempts: attempts.length,
      successRate: attempts.length ? ok.length / attempts.length : null,
      meanMs: mean(ok.map((a) => a.durationMs)),
      tps: mean(ok.map(tpsOf)),
      recognitionMeanMs: mean(rec.map((r) => r.durationMs)),
      slowest: withMean.length ? withMean.reduce((a, b) => (b.meanMs! > a.meanMs! ? b : a)) : null,
    };
  });
}

/** Comparable summary per algorithm used for one case (for "which algorithm suits me"). */
export function byAlgorithm(caseId: string, attempts: readonly Attempt[]) {
  const map = new Map<string, Attempt[]>();
  for (const a of attempts) if (a.caseId === caseId) map.set(a.algorithmId, [...(map.get(a.algorithmId) ?? []), a]);
  return [...map.entries()].map(([algorithmId, list]) => {
    const ok = list.filter((a) => a.status === "success");
    return {
      algorithmId,
      alg: list[list.length - 1]!.alg,
      attempts: list.length,
      successRate: ok.length / list.length,
      meanMs: mean(ok.map((a) => a.durationMs)),
      tps: mean(ok.map(tpsOf)),
    };
  });
}

/** Top colour of a record; records from before colour neutrality were all yellow on top. */
export const topOf = (r: { top?: StickerColor }): StickerColor => r.top ?? HOME_ORIENTATION.top;

export interface ColorAnalysis {
  color: StickerColor;
  /** Recognition drill. */
  answers: number;
  correct: number;
  accuracy: number | null;
  /** Mean time of correct answers. */
  recognitionMs: number | null;
  /** Timed drill. */
  attempts: number;
  /** Mean of clean attempts. */
  meanMs: number | null;
  tps: number | null;
}

/** Results per top colour for one set, in the fixed colour order; only colours with data. */
export function analyseByColor(set: CaseSet, input: Pick<AnalysisInput, "attempts" | "recognition">): ColorAnalysis[] {
  const inSet = <T extends { caseId: string }>(xs: readonly T[]) => xs.filter((x) => getCase(x.caseId)?.set === set);
  const recs = inSet(input.recognition);
  const atts = inSet(input.attempts);
  return STICKER_COLORS.map((color) => {
    const r = recs.filter((x) => topOf(x) === color);
    const right = r.filter((x) => x.correct);
    const a = atts.filter((x) => topOf(x) === color);
    const ok = a.filter((x) => x.status === "success");
    return {
      color,
      answers: r.length,
      correct: right.length,
      accuracy: r.length ? right.length / r.length : null,
      recognitionMs: mean(right.map((x) => x.durationMs)),
      attempts: a.length,
      meanMs: mean(ok.map((x) => x.durationMs)),
      tps: mean(ok.map(tpsOf)),
    };
  }).filter((c) => c.answers > 0 || c.attempts > 0);
}

export const fmtMs = (ms: number) => `${(ms / 1000).toFixed(2)} s`;
export const fmtTps = (tps: number) => tps.toFixed(1);
export const fmtPct = (x: number) => `${Math.round(x * 100)}%`;
