/**
 * One reviewed solve, summarised for the at-a-glance phase view: what each
 * phase took, its share of the solve, how it compares with earlier reviewed
 * solves, and which phase was slowest.
 *
 * Everything is derived from the user's boundary marks (manual, or motion
 * suggestions not yet checked). Nothing is estimated: a phase whose
 * boundaries aren't marked stays unknown, invalid marks (not a finite time,
 * or out of order) produce no times at all, and the slowest phase is only
 * named when the marks prove it.
 */
import type { SolveReview } from "../storage/model";
import { computeBreakdown, derivedBoundaries, effectiveTimes, type BoundaryId, type Markers, type Skips, type StageValue } from "./markers";

export type PhaseId = "cross" | "f2l" | "oll" | "pll";

export interface PhaseDef {
  id: PhaseId;
  label: string;
  from: BoundaryId;
  to: BoundaryId;
}

export const PHASES: readonly PhaseDef[] = [
  { id: "cross", label: "Cross", from: "start", to: "cross" },
  { id: "f2l", label: "F2L", from: "cross", to: "f2l" },
  { id: "oll", label: "OLL", from: "f2l", to: "oll" },
  { id: "pll", label: "PLL", from: "oll", to: "end" },
];

/** The boundaries that separate the four phases, in order. */
const PHASE_BOUNDS: readonly BoundaryId[] = ["start", "cross", "f2l", "oll", "end"];
const PAIR_MARKS: readonly BoundaryId[] = ["pair1", "pair2", "pair3"];

/** Phase times this close are equal at the 0.01 s the app displays, so they count as a tie. */
export const TIE_EPS = 0.005;

export const phaseLabel = (id: PhaseId) => PHASES.find((p) => p.id === id)!.label;

/**
 * Recognition vs execution for one phase. Nothing in the app measures this
 * yet (boundary marks include recognition, AUF and turning together); the
 * type exists so a future source can supply it without changing the view.
 */
export interface PhaseSplit {
  recognitionSec: number;
  executionSec: number;
}

export interface PhaseHistory {
  /** Mean of this phase over earlier reviewed solves where it was measured. */
  meanSec: number;
  /** How many solves that mean is over. */
  count: number;
}

export interface PhaseSummary {
  id: PhaseId;
  label: string;
  /** Value is null when unmarked, and also when the solve's marks are invalid. */
  stage: StageValue;
  /** The solve's phase marks are invalid, so this phase has no time. */
  invalid: boolean;
  /** Share of the whole solve (0–1); null unless both this phase and the total are known. */
  share: number | null;
  /** The phase relies on a suggested mark the user hasn't kept or changed yet. */
  fromSuggestion: boolean;
  /** Recognition vs execution; null when not measured (always, today). */
  split: PhaseSplit | null;
  /** Earlier solves; null when none measured this phase. */
  history: PhaseHistory | null;
  /** This solve minus the earlier mean (positive = slower); null without both. */
  deltaSec: number | null;
}

/**
 * A stretch of the bar between two consecutive marked boundaries. It covers
 * one phase when both its boundaries are marked, or several when the marks in
 * between are missing (their split is then unknown).
 */
export interface BarSegment {
  phases: PhaseId[];
  startSec: number;
  durationSec: number;
}

export type Slowest =
  | { kind: "known"; phase: PhaseId }
  /** Two or more phases are equally slow (at display precision). */
  | { kind: "tie"; phases: PhaseId[] }
  /** Every phase is known and none took any time (e.g. all marks at one moment). */
  | { kind: "none" }
  /** Not enough valid marks to be sure; `needs` lists the boundaries that would settle it. */
  | { kind: "unknown"; needs: BoundaryId[] };

/** Why the phase marks can't be used. `marks` are the boundaries involved. */
export interface MarkProblem {
  kind: "non-finite" | "out-of-order";
  marks: BoundaryId[];
}

export interface SolveSummary {
  phases: PhaseSummary[];
  totalSec: number | null;
  /** Segments between the first and last marked phase boundary (empty when invalid). */
  segments: BarSegment[];
  /** Phases before the first / after the last marked boundary (no length known at all). */
  leadingUnknown: PhaseId[];
  trailingUnknown: PhaseId[];
  /** Phase marks that can't be used; when set, no time, share or slowest phase is given. */
  invalid: MarkProblem | null;
  /** Same as `invalid !== null` (kept for callers that only need yes/no). */
  outOfOrder: boolean;
  /** Absolute times of marked pair boundaries inside F2L, for the bar's ticks. */
  pairTicks: number[];
  /** Individual F2L pair durations (null where not marked, and all null when `pairIssues` is non-empty). */
  pairs: (number | null)[];
  /** Pair marks that are not finite, outside (cross, F2L complete), or out of order. */
  pairIssues: BoundaryId[];
  slowest: Slowest;
  /** Number of earlier reviewed solves available for comparison (valid, any phase measured). */
  earlierSolves: number;
}

export interface SummaryOptions {
  /** Recognition/execution per phase, if a source ever provides it. */
  splits?: Partial<Record<PhaseId, PhaseSplit>>;
}

/**
 * Check the phase boundary marks: every mark must be a finite time, and the
 * marked ones must not go backwards. Equal marks are allowed here (a skipped
 * stage takes 0 s). Returns null when the marks are usable.
 */
export function phaseMarkProblem(markers: Markers, skips: Skips): MarkProblem | null {
  const derived = derivedBoundaries(skips);
  const nonFinite = PHASE_BOUNDS.filter((id) => !derived.has(id) && markers[id] !== undefined && !Number.isFinite(markers[id]));
  if (nonFinite.length) return { kind: "non-finite", marks: nonFinite };
  const t = effectiveTimes(markers, skips);
  const known = PHASE_BOUNDS.filter((id) => t[id] !== undefined);
  const marks = new Set<BoundaryId>();
  for (let k = 0; k + 1 < known.length; k++) {
    const a = known[k]!;
    const z = known[k + 1]!;
    if (t[z]! < t[a]!) {
      marks.add(a);
      marks.add(z);
    }
  }
  return marks.size ? { kind: "out-of-order", marks: PHASE_BOUNDS.filter((id) => marks.has(id)) } : null;
}

/**
 * Pair marks that can't be used: not a finite time, not strictly between the
 * cross and F2L marks (when those are known), or out of order with another
 * pair mark. Which of two out-of-order marks is wrong can't be told, so both
 * are listed.
 */
export function pairMarkIssues(t: Markers): BoundaryId[] {
  const issues = new Set<BoundaryId>();
  const lo = t.cross;
  const hi = t.f2l;
  const ok: { id: BoundaryId; v: number }[] = [];
  for (const id of PAIR_MARKS) {
    const v = t[id];
    if (v === undefined) continue;
    if (!Number.isFinite(v) || (lo !== undefined && v <= lo) || (hi !== undefined && v >= hi)) issues.add(id);
    else ok.push({ id, v });
  }
  for (let k = 0; k + 1 < ok.length; k++) {
    if (ok[k + 1]!.v <= ok[k]!.v) {
      issues.add(ok[k]!.id);
      issues.add(ok[k + 1]!.id);
    }
  }
  return PAIR_MARKS.filter((id) => issues.has(id));
}

/** Earlier reviewed solves of the same kind (user or sample) to compare against. */
export function earlierReviews(review: SolveReview, all: readonly SolveReview[]): SolveReview[] {
  return all.filter((r) => r.id !== review.id && r.sample === review.sample && r.createdAt < review.createdAt);
}

function phaseHistory(phase: PhaseId, usable: readonly SolveReview[]): PhaseHistory | null {
  const values: number[] = [];
  for (const r of usable) {
    const v = computeBreakdown(r.markers, r.skips)[phase];
    // Skips are left out: a 0 s PLL skip would drag the "typical PLL" down.
    if (v.status === "measured" && v.value !== null && Number.isFinite(v.value) && v.value >= 0) values.push(v.value);
  }
  if (!values.length) return null;
  return { meanSec: values.reduce((s, x) => s + x, 0) / values.length, count: values.length };
}

export function buildSolveSummary(review: SolveReview, allReviews: readonly SolveReview[], opts: SummaryOptions = {}): SolveSummary {
  const invalid = phaseMarkProblem(review.markers, review.skips);
  const b = computeBreakdown(review.markers, review.skips);
  const t = effectiveTimes(review.markers, review.skips);
  const total = invalid ? null : b.total.value;
  const auto = new Set(review.autoMarks ?? []);
  // Earlier solves with unusable marks would put wrong times into the average.
  const usable = earlierReviews(review, allReviews).filter((r) => !phaseMarkProblem(r.markers, r.skips));

  const phases: PhaseSummary[] = PHASES.map((p) => {
    const stage: StageValue = invalid ? { value: null, status: "missing", missing: [] } : b[p.id];
    const history = phaseHistory(p.id, usable);
    const v = stage.value;
    return {
      id: p.id,
      label: p.label,
      stage,
      invalid: invalid !== null,
      share: v !== null && total !== null && total > 0 ? v / total : null,
      fromSuggestion: v !== null && (auto.has(p.from) || auto.has(p.to)),
      split: opts.splits?.[p.id] ?? null,
      history,
      deltaSec: v !== null && stage.status === "measured" && history ? v - history.meanSec : null,
    };
  });

  // Bar segments between consecutive marked phase boundaries (none when the marks are invalid).
  const known = invalid
    ? []
    : PHASE_BOUNDS.map((id, i) => ({ id, i, t: t[id] })).filter((x): x is { id: BoundaryId; i: number; t: number } => x.t !== undefined);
  const segments: BarSegment[] = [];
  for (let k = 0; k + 1 < known.length; k++) {
    const a = known[k]!;
    const z = known[k + 1]!;
    segments.push({ phases: PHASES.slice(a.i, z.i).map((p) => p.id), startSec: a.t, durationSec: z.t - a.t });
  }
  const firstIdx = known.length ? known[0]!.i : PHASES.length;
  const lastIdx = known.length ? known[known.length - 1]!.i : PHASES.length;
  const leadingUnknown = invalid ? [] : PHASES.slice(0, firstIdx).map((p) => p.id);
  const trailingUnknown = known.length ? PHASES.slice(lastIdx).map((p) => p.id) : [];

  const pairIssues = pairMarkIssues(t);
  const pairsUsable = !invalid && !pairIssues.length;

  return {
    phases,
    totalSec: total,
    segments,
    leadingUnknown,
    trailingUnknown,
    invalid,
    outOfOrder: invalid !== null,
    pairTicks: pairsUsable ? PAIR_MARKS.map((id) => t[id]).filter((x): x is number => x !== undefined) : [],
    pairs: pairsUsable ? b.pairs.map((p) => p.value) : [null, null, null, null],
    pairIssues,
    slowest: invalid ? { kind: "unknown", needs: [] } : findSlowest(phases, segments, leadingUnknown, trailingUnknown),
    earlierSolves: usable.filter((r) => PHASES.some((p) => computeBreakdown(r.markers, r.skips)[p.id].status === "measured")).length,
  };
}

/**
 * The slowest phase, only when the marks prove it: every phase is known, or
 * each stretch whose split is unknown is itself shorter than the slowest
 * known phase (so no phase hidden inside it can be as slow). Phases within
 * TIE_EPS of the slowest are a tie. When every phase is known and all took
 * 0 s, no phase is slowest.
 */
function findSlowest(phases: PhaseSummary[], segments: BarSegment[], leading: PhaseId[], trailing: PhaseId[]): Slowest {
  const needs = [...new Set(phases.flatMap((p) => (p.stage.value === null ? (p.stage.missing ?? []) : [])))];
  const knownPhases = phases.filter((p) => p.stage.value !== null);
  const unresolved = segments.filter((s) => s.phases.length > 1);
  const allKnown = !leading.length && !trailing.length && !unresolved.length && knownPhases.length === phases.length;
  if (!knownPhases.length) return { kind: "unknown", needs };
  const max = Math.max(...knownPhases.map((p) => p.stage.value!));
  if (max <= 0) return allKnown ? { kind: "none" } : { kind: "unknown", needs };
  const settled = !leading.length && !trailing.length && unresolved.every((s) => s.durationSec < max - TIE_EPS);
  if (!settled) return { kind: "unknown", needs };
  const top = knownPhases.filter((p) => p.stage.value! >= max - TIE_EPS).map((p) => p.id);
  return top.length === 1 ? { kind: "known", phase: top[0]! } : { kind: "tie", phases: top };
}
