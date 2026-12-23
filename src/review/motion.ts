/**
 * Suggested phase marks from how much the picture moves.
 *
 * The video is reduced to one number per frame: the average brightness change
 * from the previous frame ("motion"). Turning makes a lot of motion; the cube
 * sitting still before and after the solve makes very little; recognising the
 * next step or a regrip makes a short dip. From that alone we suggest:
 *   - solve start / end: where the main burst of motion begins and stops;
 *   - step boundaries: dips inside it, matched to the steps in order, preferring
 *     dips near where that step usually ends.
 * Nothing here sees the cube. A dip can be a regrip, a step can flow into the
 * next with no dip, and inspection movement can look like solving. Every
 * suggestion is therefore shown as a suggestion for the user to check.
 */
import { derivedBoundaries, validateMarker, BOUNDARY_ORDER, type BoundaryId, type Markers, type Skips } from "./markers";

export interface MotionSample {
  /** Media time in seconds. */
  t: number;
  /** Mean absolute brightness change from the previous sample, 0–255. */
  e: number;
}

export interface Pause {
  /** When motion dropped (the step most likely finished here). */
  start: number;
  end: number;
  /** 0–1: how still it got (1 = as still as before the solve) and how long it lasted. */
  strength: number;
}

export interface MotionAnalysis {
  /** Smoothed motion profile (for drawing). */
  profile: MotionSample[];
  /** Level counted as "moving". */
  threshold: number;
  solve: { start: number; end: number } | null;
  pauses: Pause[];
  /** Suggested time per boundary; boundaries with no good candidate are absent. */
  suggestions: Markers;
  /** Why there is no solve, when there isn't one. */
  problem: string | null;
}

/** Usual point (fraction of the solve) at which each step ends, for typical CFOP splits. */
export const EXPECTED_FRACTION: Partial<Record<BoundaryId, number>> = {
  cross: 0.13,
  pair1: 0.27,
  pair2: 0.4,
  pair3: 0.52,
  f2l: 0.64,
  oll: 0.8,
};

const SMOOTH_S = 0.12;
const MERGE_GAP_S = 1.2;
const MIN_SOLVE_S = 1;
const MIN_PAUSE_S = 0.08;
/** Light smoothing for lulls, so one quiet frame isn't a lull. */
const LULL_SMOOTH_S = 0.1;
/** Motion "around" a moment: the upper quartile over this window (the pause itself doesn't pull it down). */
const LULL_WINDOW_S = 1.5;
/** A lull is motion below this fraction of the motion around it… */
const LULL_RATIO = 0.7;
/** …and counts as a full-depth pause when it falls this far (fraction) below it. */
const LULL_FULL_DEPTH = 0.6;
/** Score lost per unit of distance (fraction of the solve) from the expected point. */
const DISTANCE_COST = 2.5;
/** Score lost for leaving a required boundary without a suggestion. */
const MISSING_REQUIRED_COST = 0.6;
/** No step is shorter than this, so pauses this close to the solve's start or end aren't step ends. */
const MIN_STEP_S = 0.6;
const OPTIONAL: ReadonlySet<BoundaryId> = new Set(["pair1", "pair2", "pair3"]);

function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))));
  return sorted[i]!;
}

/** Centred moving average over a time window. */
export function smooth(samples: readonly MotionSample[], windowS = SMOOTH_S): MotionSample[] {
  const out: MotionSample[] = [];
  let lo = 0;
  let hi = 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    const t = samples[i]!.t;
    while (hi < samples.length && samples[hi]!.t <= t + windowS / 2) sum += samples[hi++]!.e;
    while (samples[lo]!.t < t - windowS / 2) sum -= samples[lo++]!.e;
    out.push({ t, e: sum / (hi - lo) });
  }
  return out;
}

/** Boundaries the user can mark, in order (skipped stages' boundaries are derived, not marked). */
export function markableBoundaries(skips: Skips): BoundaryId[] {
  const derived = derivedBoundaries(skips);
  return BOUNDARY_ORDER.filter((b) => !derived.has(b));
}

/**
 * `expected` replaces the typical split fractions, e.g. with this solve's own
 * turn counts per step when its moves are known (see solveState.moveFractions).
 */
export function analyseMotion(
  raw: readonly MotionSample[],
  targets: readonly BoundaryId[] = BOUNDARY_ORDER,
  expected: Partial<Record<BoundaryId, number>> = EXPECTED_FRACTION,
): MotionAnalysis {
  const samples = [...raw].filter((s) => Number.isFinite(s.t) && Number.isFinite(s.e)).sort((a, b) => a.t - b.t);
  const none = (problem: string, profile: MotionSample[] = [], threshold = 0): MotionAnalysis => ({ profile, threshold, solve: null, pauses: [], suggestions: {}, problem });
  if (samples.length < 10) return none("The video is too short to analyse.");
  const profile = smooth(samples);
  const sorted = profile.map((s) => s.e).sort((a, b) => a - b);
  const still = percentile(sorted, 0.1);
  const busy = percentile(sorted, 0.9);
  if (busy - still < 0.6 || busy < still * 1.6) return none("There isn't enough difference between moving and still parts of this video to find the solve.", profile, busy);
  const threshold = still + 0.3 * (busy - still);

  // Bursts of motion, joined across short gaps; the solve is the burst with the most movement in it.
  const bursts: { a: number; b: number; i0: number; i1: number; work: number }[] = [];
  for (let i = 0; i < profile.length; i++) {
    if (profile[i]!.e <= threshold) continue;
    let j = i;
    while (j + 1 < profile.length && profile[j + 1]!.e > threshold) j++;
    const prev = bursts[bursts.length - 1];
    if (prev && profile[i]!.t - prev.b <= MERGE_GAP_S) {
      prev.b = profile[j]!.t;
      prev.i1 = j;
    } else bursts.push({ a: profile[i]!.t, b: profile[j]!.t, i0: i, i1: j, work: 0 });
    i = j;
  }
  for (const b of bursts) for (let i = b.i0; i <= b.i1; i++) b.work += Math.max(0, profile[i]!.e - still) * stepAt(profile, i);
  const best = bursts.filter((b) => b.b - b.a >= MIN_SOLVE_S).sort((x, y) => y.work - x.work)[0];
  if (!best) return none("No long stretch of movement was found. Is the whole solve in the clip?", profile, threshold);
  const solve = { start: round(best.a), end: round(best.b) };

  // Pauses inside the solve, found two ways:
  //  - a stop: motion falls below halfway between "still" and the solve's typical
  //    motion (unsmoothed samples, since smoothing would average a quick stop away);
  //  - a lull: motion falls well below the motion around it. Real hands rarely stop
  //    between steps; they slow down for a moment while the cube is regripped or
  //    turned to look at the next step, so this is what most real step ends look like.
  const inside = samples.slice(best.i0, best.i1 + 1);
  const typical = percentile(inside.map((s) => s.e).sort((a, b) => a - b), 0.5);
  const dipLevel = still + 0.5 * (typical - still);
  const light = smooth(inside, LULL_SMOOTH_S);
  const around = localLevel(inside, LULL_WINDOW_S);
  /** How far sample k of the solve is into a pause, 0 (not paused) to 1. */
  const depthAt = (k: number) => {
    const stop = (dipLevel - inside[k]!.e) / Math.max(1e-6, dipLevel - still);
    const lull = (1 - light[k]!.e / Math.max(1e-6, around[k]!)) / LULL_FULL_DEPTH;
    return Math.max(stop > 0 ? Math.min(1, stop) : 0, light[k]!.e < LULL_RATIO * around[k]! ? Math.min(1, lull) : 0);
  };
  const pauses: Pause[] = [];
  const last = inside.length - 1;
  for (let k = 1; k < last; k++) {
    let depth = depthAt(k);
    if (depth <= 0) continue;
    let j = k;
    while (j + 1 < last && depthAt(j + 1) > 0) depth = Math.max(depth, depthAt(++j));
    const start = inside[k]!.t;
    const end = inside[j]!.t;
    const span = end - start + stepAt(inside, k);
    if (span >= MIN_PAUSE_S) {
      const length = Math.min(1, span / 0.35);
      pauses.push({ start: round(start), end: round(end), strength: round(0.6 * depth + 0.4 * length, 3) });
    }
    k = j;
  }

  const suggestions: Markers = {};
  if (targets.length >= 2) {
    suggestions[targets[0]!] = solve.start;
    suggestions[targets[targets.length - 1]!] = solve.end;
    const inner = targets.slice(1, -1);
    const picked = assignPauses(inner, pauses, solve, expected);
    inner.forEach((b, k) => {
      if (picked[k] !== null) suggestions[b] = pauses[picked[k]!]!.start;
    });
  }
  return { profile, threshold, solve, pauses, suggestions, problem: null };
}

/**
 * Match pauses to boundaries in order (each pause used at most once), maximising
 * pause strength minus distance from where each step usually ends.
 * Returns, per boundary, the index of its pause or null.
 */
export function assignPauses(
  boundaries: readonly BoundaryId[],
  pauses: readonly Pause[],
  solve: { start: number; end: number },
  expected: Partial<Record<BoundaryId, number>> = EXPECTED_FRACTION,
): (number | null)[] {
  const n = boundaries.length;
  const m = pauses.length;
  const span = Math.max(1e-6, solve.end - solve.start);
  const score = (bi: number, pj: number) => {
    const t = pauses[pj]!.start;
    if (t - solve.start < MIN_STEP_S || solve.end - t < MIN_STEP_S) return -Infinity;
    const frac = (pauses[pj]!.start - solve.start) / span;
    return pauses[pj]!.strength - DISTANCE_COST * Math.abs(frac - (expected[boundaries[bi]!] ?? EXPECTED_FRACTION[boundaries[bi]!] ?? frac));
  };
  const skipCost = (bi: number) => (OPTIONAL.has(boundaries[bi]!) ? 0 : -MISSING_REQUIRED_COST);
  // dp[i][j]: best total for the first i boundaries using the first j pauses.
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(-Infinity));
  const how: ("skipB" | "skipP" | "match")[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill("skipP"));
  dp[0]![0] = 0;
  for (let i = 0; i <= n; i++) {
    for (let j = 0; j <= m; j++) {
      if (i === 0 && j === 0) continue;
      let best = -Infinity;
      let move: "skipB" | "skipP" | "match" = "skipP";
      if (j > 0 && dp[i]![j - 1]! > best) [best, move] = [dp[i]![j - 1]!, "skipP"];
      if (i > 0 && dp[i - 1]![j]! + skipCost(i - 1) > best) [best, move] = [dp[i - 1]![j]! + skipCost(i - 1), "skipB"];
      if (i > 0 && j > 0) {
        const s = dp[i - 1]![j - 1]! + score(i - 1, j - 1);
        if (s > best) [best, move] = [s, "match"];
      }
      dp[i]![j] = best;
      how[i]![j] = move;
    }
  }
  const out: (number | null)[] = new Array(n).fill(null);
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    const mv = how[i]![j]!;
    if (mv === "match") out[--i] = --j;
    else if (mv === "skipB") i--;
    else j--;
  }
  return out;
}

/**
 * Put suggestions into the boundaries that aren't marked yet. Marks the user
 * made are never changed, and a suggestion that would break the order is left out.
 */
export function fillFromSuggestions(
  markers: Markers,
  skips: Skips,
  suggestions: Markers,
  duration: number | null,
): { markers: Markers; filled: BoundaryId[]; conflicts: BoundaryId[] } {
  const next: Markers = { ...markers };
  const filled: BoundaryId[] = [];
  const conflicts: BoundaryId[] = [];
  for (const id of markableBoundaries(skips)) {
    const t = suggestions[id];
    if (t === undefined || next[id] !== undefined) continue;
    if (validateMarker(next, skips, id, t, duration)) conflicts.push(id);
    else {
      next[id] = t;
      filled.push(id);
    }
  }
  return { markers: next, filled, conflicts };
}

/** Upper quartile of e over a centred time window, per sample. */
function localLevel(samples: readonly MotionSample[], windowS: number): number[] {
  const out: number[] = [];
  let lo = 0;
  let hi = 0;
  for (let i = 0; i < samples.length; i++) {
    const t = samples[i]!.t;
    while (hi < samples.length && samples[hi]!.t <= t + windowS / 2) hi++;
    while (samples[lo]!.t < t - windowS / 2) lo++;
    out.push(percentile(samples.slice(lo, hi).map((s) => s.e).sort((a, b) => a - b), 0.75));
  }
  return out;
}

function stepAt(p: readonly MotionSample[], i: number): number {
  const a = p[Math.max(0, i - 1)]!.t;
  const b = p[Math.min(p.length - 1, i + 1)]!.t;
  return i === 0 || i === p.length - 1 ? b - a : (b - a) / 2;
}

const round = (x: number, places = 2) => Math.round(x * 10 ** places) / 10 ** places;
