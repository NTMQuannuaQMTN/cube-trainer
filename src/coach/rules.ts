/**
 * Rule-based coaching. Small, readable rules over the user's stored records.
 * Each recommendation lists the observations it is based on (with record ids)
 * and how many samples support it. No model, no network, no hidden scoring.
 */
import { boundaryLabel, computeBreakdown, effectiveTimes, formatDuration, formatTime, type BoundaryId, type Breakdown } from "../review/markers";
import type { Attempt, SolveReview } from "../storage/model";
import { getCase, type CaseSet } from "../training/cases";
import { fmtMs, median } from "./stats";

export type RuleId =
  | "start-with-a-solve"
  | "complete-review"
  | "identify-pll"
  | "repeated-mistakes"
  | "phase-share"
  | "practise-solve-case"
  | "consistency"
  | "record-another-solve"
  | "no-clear-focus";

export type Confidence = "insufficient" | "tentative" | "moderate";

export type EvidenceRef =
  | { kind: "review"; reviewId: string }
  | { kind: "attempts"; attemptIds: string[] };

export interface Observation {
  text: string;
  ref: EvidenceRef;
}

export type CoachAction =
  | { kind: "drill"; caseIds: string[]; label: string }
  | { kind: "review-interval"; reviewId: string; from: BoundaryId; to: BoundaryId; label: string }
  | { kind: "complete-review"; reviewId: string; label: string }
  | { kind: "record-solve"; label: string };

export interface Recommendation {
  id: string;
  ruleId: RuleId;
  priority: number;
  focus: string;
  explanation: string;
  observations: Observation[];
  sampleCount: number;
  sampleLabel: string;
  confidence: Confidence;
  caveat: string | null;
  action: CoachAction;
}

export interface CoachResult {
  recommendations: Recommendation[];
  /** Things the rules noticed but cannot act on. */
  notes: string[];
}

/** Thresholds, kept together so they are easy to read and test. */
export const RULES = {
  mistakes: { window: 20, minMistakes: 2, minRate: 0.25, moderateAt: 8 },
  phaseShare: { cross: 0.2, f2l: 0.6, recentReviews: 3, moderateAt: 2 },
  consistency: { window: 12, minSuccesses: 5, spreadRatio: 0.5 },
  practisedEnough: 10,
  recordAnotherAfter: 12,
} as const;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function latest<T extends { createdAt: number }>(xs: readonly T[]): T | null {
  return xs.reduce<T | null>((a, b) => (a === null || b.createdAt > a.createdAt ? b : a), null);
}

function reviewDate(r: SolveReview) {
  return new Date(r.createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function ruleCompleteReview(r: SolveReview, b: Breakdown): Recommendation | null {
  if (b.complete) return null;
  const marked = Object.keys(r.markers) as BoundaryId[];
  return {
    id: `complete-review:${r.id}`,
    ruleId: "complete-review",
    priority: 100,
    focus: "Finish marking your latest solve",
    explanation:
      "Some required boundaries are not marked yet, so the phase times for that solve can't be calculated. Nothing is estimated for missing marks.",
    observations: [
      {
        text: `Marked: ${marked.length ? marked.map(boundaryLabel).join(", ") : "nothing yet"}.`,
        ref: { kind: "review", reviewId: r.id },
      },
      { text: `Still needed: ${b.missingRequired.map(boundaryLabel).join(", ")}.`, ref: { kind: "review", reviewId: r.id } },
    ],
    sampleCount: 1,
    sampleLabel: "1 solve review (incomplete)",
    confidence: "insufficient",
    caveat: null,
    action: { kind: "complete-review", reviewId: r.id, label: "Continue the review" },
  };
}

function ruleIdentifyPll(r: SolveReview, b: Breakdown): Recommendation | null {
  if (!b.complete || r.pll.kind !== "unknown" || r.skips.pll) return null;
  const t = effectiveTimes(r.markers, r.skips);
  return {
    id: `identify-pll:${r.id}`,
    ruleId: "identify-pll",
    priority: 65,
    focus: "Identify the PLL case in your latest solve",
    explanation:
      "The PLL case is marked Unknown. If you can tell which case it was from the video, a matching drill can be suggested. It is fine to leave it Unknown if the footage isn't clear.",
    observations: [
      {
        text: `PLL stage ${formatTime(t.oll!)}–${formatTime(t.end!)} (${formatDuration(b.pll.value ?? 0)}, manually marked). Case: Unknown.`,
        ref: { kind: "review", reviewId: r.id },
      },
    ],
    sampleCount: 1,
    sampleLabel: "1 solve review",
    confidence: "insufficient",
    caveat: null,
    action: { kind: "review-interval", reviewId: r.id, from: "oll", to: "end", label: "Rewatch the PLL stage" },
  };
}

function ruleRepeatedMistakes(attempts: readonly Attempt[]): Recommendation[] {
  const byCase = new Map<string, Attempt[]>();
  for (const a of [...attempts].sort((x, y) => x.timestamp - y.timestamp)) {
    byCase.set(a.caseId, [...(byCase.get(a.caseId) ?? []), a]);
  }
  const out: Recommendation[] = [];
  for (const [caseId, list] of byCase) {
    const recent = list.slice(-RULES.mistakes.window);
    const mistakes = recent.filter((a) => a.status === "mistake");
    const rate = mistakes.length / recent.length;
    if (mistakes.length < RULES.mistakes.minMistakes || rate < RULES.mistakes.minRate) continue;
    const c = getCase(caseId);
    if (!c) continue;
    out.push({
      id: `repeated-mistakes:${caseId}`,
      ruleId: "repeated-mistakes",
      priority: 85 + rate,
      focus: `Make ${c.name} reliable`,
      explanation: `You marked several ${c.name} attempts as mistakes. Slow, accurate repetitions are a reasonable next step before pushing for speed.`,
      observations: [
        {
          text: `${mistakes.length} of your last ${plural(recent.length, `${c.name} attempt`)} marked Mistake (${Math.round(rate * 100)}%).`,
          ref: { kind: "attempts", attemptIds: recent.map((a) => a.id) },
        },
      ],
      sampleCount: recent.length,
      sampleLabel: `${plural(recent.length, "drill attempt")} of ${c.name}`,
      confidence: recent.length >= RULES.mistakes.moderateAt ? "moderate" : "tentative",
      caveat: "Mistakes are self-reported — the app can't see your cube.",
      action: { kind: "drill", caseIds: [caseId], label: `Drill ${c.name}` },
    });
  }
  return out;
}

function rulePhaseShare(complete: readonly { r: SolveReview; b: Breakdown }[]): Recommendation | null {
  const recent = [...complete].sort((a, b) => b.r.createdAt - a.r.createdAt).slice(0, RULES.phaseShare.recentReviews);
  if (!recent.length) return null;
  const check = (phase: "cross" | "f2l") =>
    recent.filter(({ b }) => b.total.value && b[phase].value !== null && b[phase].value! / b.total.value > RULES.phaseShare[phase]);
  for (const phase of ["f2l", "cross"] as const) {
    const flagged = check(phase);
    const newest = recent[0]!;
    if (!flagged.length || !flagged.includes(newest)) continue;
    const { r, b } = newest;
    const name = phase === "f2l" ? "F2L" : "Cross";
    const threshold = Math.round(RULES.phaseShare[phase] * 100);
    const moderate = flagged.length >= RULES.phaseShare.moderateAt;
    const from: BoundaryId = phase === "f2l" ? "cross" : "start";
    const to: BoundaryId = phase === "f2l" ? "f2l" : "cross";
    const observations: Observation[] = flagged.map(({ r: fr, b: fb }) => ({
      text: `Solve reviewed ${reviewDate(fr)}: ${name} ${formatDuration(fb[phase].value!)} of ${formatDuration(fb.total.value!)} total (${Math.round((fb[phase].value! / fb.total.value!) * 100)}%).`,
      ref: { kind: "review", reviewId: fr.id },
    }));
    let label = `Rewatch ${name} (${formatTime(r.markers[from]!)}–${formatTime(r.markers[to]!)})`;
    let reviewFrom: BoundaryId = from;
    let reviewTo: BoundaryId = to;
    if (phase === "f2l") {
      const ids: BoundaryId[] = ["cross", "pair1", "pair2", "pair3", "f2l"];
      const measured = b.pairs.map((p, i) => ({ p, i })).filter(({ p }) => p.value !== null);
      if (measured.length) {
        const slow = measured.reduce((a, c) => (c.p.value! > a.p.value! ? c : a));
        observations.push({
          text: `Slowest individually marked pair in the latest solve: pair ${slow.i + 1} (${formatDuration(slow.p.value!)}).${measured.length < 4 ? ` ${4 - measured.length} pair time(s) unknown — not all pair boundaries were marked.` : ""}`,
          ref: { kind: "review", reviewId: r.id },
        });
        reviewFrom = ids[slow.i]!;
        reviewTo = ids[slow.i + 1]!;
        label = `Rewatch F2L pair ${slow.i + 1} (${formatTime(r.markers[reviewFrom]!)}–${formatTime(r.markers[reviewTo]!)})`;
      } else {
        observations.push({ text: "Individual pair times are unknown (pair boundaries not marked).", ref: { kind: "review", reviewId: r.id } });
      }
    }
    return {
      id: `phase-share:${phase}:${r.id}`,
      ruleId: "phase-share",
      priority: moderate ? 75 : 62,
      focus: phase === "f2l" ? "Look at your F2L before drilling last layer" : "Look at your cross",
      explanation: `${name} took a large share of ${moderate ? "your recent solves" : "this solve"} (over ${threshold}%, a rough rule of thumb for CFOP). Rewatching that part of the video can show pauses or extra moves worth working on.`,
      observations,
      sampleCount: recent.length,
      sampleLabel: `${plural(flagged.length, "solve")} of ${plural(recent.length, "recent reviewed solve")} above ${threshold}%`,
      confidence: moderate ? "moderate" : "tentative",
      caveat: moderate
        ? "Phase shares vary by solver; this is a rule of thumb, not a standard."
        : "Based on one solve — a hint, not a diagnosis. Review more solves to see whether it's a pattern.",
      action: { kind: "review-interval", reviewId: r.id, from: reviewFrom, to: reviewTo, label },
    };
  }
  return null;
}

function rulePractiseSolveCase(r: SolveReview, b: Breakdown, attempts: readonly Attempt[], set: CaseSet): Recommendation | null {
  const label = set === "PLL" ? r.pll : r.oll;
  const stage = set === "PLL" ? b.pll : b.oll;
  if (!b.complete || label.kind !== "case" || stage.status !== "measured" || stage.value === null) return null;
  const c = getCase(label.id);
  if (!c) return null;
  const since = attempts.filter((a) => a.caseId === c.id && a.timestamp > r.createdAt);
  const practised = since.length >= RULES.practisedEnough;
  const observations: Observation[] = [
    {
      text: `Latest reviewed solve (${reviewDate(r)}): ${set} marked as ${c.name}; ${set} stage ${formatDuration(stage.value)} (manually marked).`,
      ref: { kind: "review", reviewId: r.id },
    },
  ];
  if (since.length) {
    const ok = since.filter((a) => a.status === "success").map((a) => a.durationMs);
    observations.push({
      text: `Since then: ${plural(since.length, `${c.name} drill attempt`)}, ${ok.length} successful${ok.length ? `, median ${fmtMs(median(ok)!)} on the drill timer` : ""}.`,
      ref: { kind: "attempts", attemptIds: since.map((a) => a.id) },
    });
  }
  return {
    id: `practise-solve-case:${set}:${r.id}`,
    ruleId: "practise-solve-case",
    priority: practised ? 35 : set === "PLL" ? 60 : 58,
    focus: practised ? `${c.name}: already practised since this solve` : `Practise ${c.name}`,
    explanation: practised
      ? `You've drilled ${c.name} since this solve. Another drill is optional; recording a new solve will show more.`
      : `${c.name} came up in your latest reviewed solve. A short focused drill is a simple next step.`,
    observations,
    sampleCount: 1,
    sampleLabel: "1 reviewed solve",
    confidence: "tentative",
    caveat: `One solve is a starting point, not a diagnosis. The marked ${set} stage includes recognising the case and any adjustment turns; this app does not separate them.`,
    action: { kind: "drill", caseIds: [c.id], label: `Drill ${c.name}` },
  };
}

function ruleConsistency(attempts: readonly Attempt[]): Recommendation[] {
  const groups = new Map<string, Attempt[]>();
  for (const a of [...attempts].sort((x, y) => x.timestamp - y.timestamp)) {
    if (a.status !== "success") continue;
    const k = `${a.caseId}\u0000${a.algorithmId}`;
    groups.set(k, [...(groups.get(k) ?? []), a]);
  }
  const out: Recommendation[] = [];
  for (const list of groups.values()) {
    const recent = list.slice(-RULES.consistency.window);
    if (recent.length < RULES.consistency.minSuccesses) continue;
    const times = recent.map((a) => a.durationMs);
    const med = median(times)!;
    const lo = Math.min(...times);
    const hi = Math.max(...times);
    if ((hi - lo) / med < RULES.consistency.spreadRatio) continue;
    const c = getCase(recent[0]!.caseId);
    if (!c) continue;
    out.push({
      id: `consistency:${c.id}:${recent[0]!.algorithmId}`,
      ruleId: "consistency",
      priority: 45,
      focus: `Even out your ${c.name} times`,
      explanation: `Your successful ${c.name} attempts vary quite a lot. Practising at a steady pace you can repeat is a reasonable goal — the spread doesn't mean the algorithm is wrong for you.`,
      observations: [
        {
          text: `${plural(recent.length, "comparable successful attempt")} (same case and algorithm): median ${fmtMs(med)}, fastest ${fmtMs(lo)}, slowest ${fmtMs(hi)}.`,
          ref: { kind: "attempts", attemptIds: recent.map((a) => a.id) },
        },
      ],
      sampleCount: recent.length,
      sampleLabel: `${plural(recent.length, "successful drill attempt")}`,
      confidence: recent.length >= 10 ? "moderate" : "tentative",
      caveat: "Drill times start from a known case, so they aren't comparable with PLL stage times from a full solve.",
      action: { kind: "drill", caseIds: [c.id], label: `Drill ${c.name}` },
    });
  }
  return out;
}

function ruleRecordAnother(latestReview: SolveReview | null, attempts: readonly Attempt[]): Recommendation | null {
  const since = latestReview ? attempts.filter((a) => a.timestamp > latestReview.createdAt) : attempts;
  if (since.length < RULES.recordAnotherAfter && latestReview) return null;
  if (!since.length) return null;
  return {
    id: "record-another-solve",
    ruleId: "record-another-solve",
    priority: 50,
    focus: latestReview ? "Record and review another full solve" : "Review a full solve",
    explanation: latestReview
      ? "You've practised since your last reviewed solve. A new solve review shows where time goes now. One solve can't show that practice caused a change, but several reviews over time give a clearer picture."
      : "You have drill practice but no reviewed solve yet. A solve review shows where time goes across the whole solve, not just PLL.",
    observations: [
      {
        text: `${plural(since.length, "drill attempt")} recorded ${latestReview ? `since the solve reviewed ${reviewDate(latestReview)}` : "with no solve review yet"}.`,
        ref: { kind: "attempts", attemptIds: since.map((a) => a.id) },
      },
    ],
    sampleCount: since.length,
    sampleLabel: plural(since.length, "drill attempt"),
    confidence: "insufficient",
    caveat: null,
    action: { kind: "record-solve", label: "Open a solve video" },
  };
}

export function recommend(reviews: readonly SolveReview[], attempts: readonly Attempt[]): CoachResult {
  const notes: string[] = [];
  const recs: Recommendation[] = [];
  if (!reviews.length && !attempts.length) {
    return {
      notes,
      recommendations: [
        {
          id: "start-with-a-solve",
          ruleId: "start-with-a-solve",
          priority: 1,
          focus: "Start by reviewing one of your solves",
          explanation: "There are no records yet. Mark the phases of a recorded solve to get a first, tentative suggestion — or open the trainer directly.",
          observations: [],
          sampleCount: 0,
          sampleLabel: "no records",
          confidence: "insufficient",
          caveat: null,
          action: { kind: "record-solve", label: "Open a solve video" },
        },
      ],
    };
  }
  const withBreakdown = reviews.map((r) => ({ r, b: computeBreakdown(r.markers, r.skips) }));
  const newest = latest(reviews);
  const newestB = newest ? withBreakdown.find((x) => x.r === newest)!.b : null;
  if (newest && newestB) {
    const cr = ruleCompleteReview(newest, newestB);
    if (cr) recs.push(cr);
    const ip = ruleIdentifyPll(newest, newestB);
    if (ip) recs.push(ip);
    for (const set of ["PLL", "OLL"] as const) {
      const pp = rulePractiseSolveCase(newest, newestB, attempts, set);
      if (pp) recs.push(pp);
    }
  }
  const ps = rulePhaseShare(withBreakdown.filter((x) => x.b.complete));
  if (ps) recs.push(ps);
  recs.push(...ruleRepeatedMistakes(attempts));
  recs.push(...ruleConsistency(attempts));
  const ra = ruleRecordAnother(newest, attempts);
  if (ra) recs.push(ra);
  if (!recs.length) {
    recs.push({
      id: "no-clear-focus",
      ruleId: "no-clear-focus",
      priority: 1,
      focus: "No clear focus yet",
      explanation:
        "None of the rules found something specific to work on from the records so far. Reviewing more solves gives the rules more to go on.",
      observations: newest ? [{ text: `Latest solve reviewed ${reviewDate(newest)}; ${plural(reviews.length, "review")} and ${plural(attempts.length, "drill attempt")} stored.`, ref: { kind: "review", reviewId: newest.id } }] : [],
      sampleCount: reviews.length + attempts.length,
      sampleLabel: `${plural(reviews.length, "review")}, ${plural(attempts.length, "attempt")}`,
      confidence: "insufficient",
      caveat: null,
      action: { kind: "record-solve", label: "Review another solve" },
    });
  }
  recs.sort((a, b) => b.priority - a.priority);
  return { recommendations: recs, notes };
}

/** Human-readable list of rules for the "How this works" panel. */
export const RULE_DESCRIPTIONS: readonly { id: RuleId; text: string }[] = [
  { id: "complete-review", text: "If your latest review is missing required marks, finish it first. Missing times are never estimated." },
  { id: "repeated-mistakes", text: `If at least ${RULES.mistakes.minMistakes} of your last ${RULES.mistakes.window} attempts of a case (and ≥${RULES.mistakes.minRate * 100}%) are marked Mistake, drill that case.` },
  { id: "phase-share", text: `If Cross is over ${RULES.phaseShare.cross * 100}% or F2L over ${RULES.phaseShare.f2l * 100}% of a reviewed solve, rewatch that part of the video. Two or more of the last ${RULES.phaseShare.recentReviews} solves raises confidence.` },
  { id: "identify-pll", text: "If the latest solve's PLL case is Unknown, suggest rewatching the PLL stage." },
  { id: "practise-solve-case", text: "If you identified the OLL or PLL case in your latest solve, suggest drilling it (tentative: one solve)." },
  { id: "record-another-solve", text: `After ${RULES.recordAnotherAfter} or more drill attempts since your last review, suggest reviewing a new solve.` },
  { id: "consistency", text: `With ${RULES.consistency.minSuccesses}+ successful attempts of one case and algorithm, a wide spread (slowest − fastest ≥ ${RULES.consistency.spreadRatio * 100}% of the median) suggests working on consistency.` },
];
