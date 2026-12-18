/**
 * Advice for the slowest phase of one reviewed solve. Like the rest of the
 * coach it is a few readable rules over the user's own records: every fact
 * quotes a number from the marks, earlier reviews or drills, and nothing is
 * estimated. Drill times are shown beside the solve's stage time, never
 * subtracted from it, because a drill starts from a known case.
 */
import { boundaryLabel, formatDuration, type BoundaryId } from "../review/markers";
import { phaseLabel, type PhaseId, type SolveSummary } from "../review/solveSummary";
import type { Attempt, RecognitionAttempt, SolveReview } from "../storage/model";
import { getCase } from "../training/cases";
import { RULES } from "./rules";
import { mean } from "./stats";

export type PhaseAction =
  | { kind: "rewatch"; from: BoundaryId; to: BoundaryId; label: string }
  | { kind: "drill"; caseId: string; label: string }
  | { kind: "identify-case"; label: string };

export interface PhaseAdvice {
  phase: PhaseId;
  /** Numbers from this solve and earlier ones, one per line. */
  facts: string[];
  /** What to do about it. */
  tip: string;
  action: PhaseAction | null;
  caveat: string | null;
}

export interface AdviceInput {
  attempts: readonly Attempt[];
  recognition: readonly RecognitionAttempt[];
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
const signed = (s: number) => `${s >= 0 ? "+" : "−"}${Math.abs(s).toFixed(2)} s`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Advice for the slowest phase, or null when there isn't exactly one (unknown, tie, none, invalid marks). */
export function adviseSlowestPhase(summary: SolveSummary, review: SolveReview, input: AdviceInput): PhaseAdvice | null {
  if (summary.invalid || summary.slowest.kind !== "known") return null;
  return advisePhase(summary.slowest.phase, [], summary, review, input);
}

/** Advice for the slowest phase, or one block per phase when several are joint slowest. Empty otherwise. */
export function adviseSlowest(summary: SolveSummary, review: SolveReview, input: AdviceInput): PhaseAdvice[] {
  if (summary.invalid) return [];
  const s = summary.slowest;
  if (s.kind === "known") return [advisePhase(s.phase, [], summary, review, input)];
  if (s.kind === "tie") return s.phases.map((id) => advisePhase(id, s.phases.filter((x) => x !== id), summary, review, input));
  return [];
}

const joinNames = (ids: readonly PhaseId[]) => {
  const names = ids.map(phaseLabel);
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
};

function advisePhase(id: PhaseId, tiedWith: readonly PhaseId[], summary: SolveSummary, review: SolveReview, input: AdviceInput): PhaseAdvice {
  const p = summary.phases.find((x) => x.id === id)!;
  const v = p.stage.value!;
  const name = phaseLabel(id);
  const facts: string[] = [];
  const rank = tiedWith.length ? `joint longest with ${joinNames(tiedWith)}` : "the longest phase";

  facts.push(
    summary.totalSec !== null && p.share !== null
      ? `${name} took ${formatDuration(v)}, ${pct(p.share)} of the ${formatDuration(summary.totalSec)} solve, ${rank}.`
      : `${name} took ${formatDuration(v)}, ${rank}.`,
  );
  if (p.history && p.deltaSec !== null) {
    // A percent change needs a non-zero earlier average.
    const pctDiff = p.history.meanSec > 0 ? Math.round((p.deltaSec / p.history.meanSec) * 100) : null;
    facts.push(
      `Your earlier ${name} average is ${formatDuration(p.history.meanSec)} over ${plural(p.history.count, "reviewed solve")}: this one is ${signed(p.deltaSec)}${pctDiff !== null ? ` (${pctDiff >= 0 ? "+" : "−"}${Math.abs(pctDiff)}%)` : ""}.`,
    );
  } else {
    facts.push(`No earlier reviewed solve has ${name} marked, so there is nothing to compare with yet.`);
  }
  if (p.fromSuggestion) facts.push("This time uses a suggested mark you haven't checked yet.");

  if (id === "cross" || id === "f2l") {
    const threshold = RULES.phaseShare[id];
    if (p.share !== null) {
      facts.push(
        p.share > threshold
          ? `That's above the ${pct(threshold)} rule of thumb the coach uses for ${name}.`
          : `That's within the ${pct(threshold)} rule of thumb the coach uses for ${name}, so being ${tiedWith.length ? "among the longest phases" : "the longest phase"} is expected.`,
      );
    }
  }

  if (id === "cross") {
    return {
      phase: id,
      facts,
      tip: "Rewatch from the start to the finished cross. Look for pauses after inspection and moves that get undone. Planning the whole cross during inspection removes most of those.",
      action: { kind: "rewatch", from: "start", to: "cross", label: "Rewatch the cross" },
      caveat: null,
    };
  }

  if (id === "f2l") {
    const ids: BoundaryId[] = ["cross", "pair1", "pair2", "pair3", "f2l"];
    // summary.pairs is already all-null when any pair mark is unusable; say why.
    if (summary.pairIssues.length) {
      facts.push(`Pair marks out of order or outside F2L (${summary.pairIssues.map(boundaryLabel).join(", ")}), so individual pair times aren't used.`);
    }
    const marked = summary.pairs.map((d, i) => ({ d, i })).filter((x): x is { d: number; i: number } => x.d !== null && x.d > 0);
    // A "slowest pair" needs at least two pair times to compare.
    if (marked.length === 1) {
      const only = marked[0]!;
      facts.push(`Only pair ${only.i + 1} has both its marks (${formatDuration(only.d)}); 3 pair times unknown, so the slowest pair can't be named.`);
    }
    if (marked.length >= 2) {
      const slow = marked.reduce((a, c) => (c.d > a.d ? c : a));
      const others = marked.filter((x) => x !== slow).map((x) => x.d);
      facts.push(
        `Slowest marked pair: pair ${slow.i + 1}, ${formatDuration(slow.d)}${others.length ? ` (other marked pairs average ${formatDuration(mean(others)!)})` : ""}.${marked.length < 4 ? ` ${plural(4 - marked.length, "pair time")} unknown.` : ""}`,
      );
      return {
        phase: id,
        facts,
        tip: `Rewatch pair ${slow.i + 1}. A pause before a pair usually means it wasn't spotted while the previous one was going in (look-ahead), and a long pair often means extra moves to free a stuck piece.`,
        action: { kind: "rewatch", from: ids[slow.i]!, to: ids[slow.i + 1]!, label: `Rewatch pair ${slow.i + 1}` },
        caveat: null,
      };
    }
    return {
      phase: id,
      facts,
      tip: summary.pairIssues.length
        ? "Fix the F2L pair marks to see which pair costs the most. Meanwhile, rewatch F2L for pauses between pairs (look-ahead) and extra moves."
        : "Mark the F2L pair boundaries to see which pair costs the most. Then rewatch it for pauses between pairs (look-ahead) and extra moves.",
      action: { kind: "rewatch", from: "cross", to: "f2l", label: "Rewatch F2L" },
      caveat: null,
    };
  }

  // OLL or PLL: tie the advice to the identified case and the user's drills of it.
  const set = id === "oll" ? "OLL" : "PLL";
  const label = review[id];
  const rewatch: PhaseAction = { kind: "rewatch", from: id === "oll" ? "f2l" : "oll", to: id === "oll" ? "oll" : "end", label: `Rewatch ${set}` };
  if (label.kind !== "case" || !getCase(label.id)) {
    return {
      phase: id,
      facts: [...facts, `The ${set} case isn't identified.`],
      tip: `Pick the ${set} case under “Cases in this solve” to get a drill for it. If you can't tell from the video, rewatch the ${set} stage.`,
      action: { kind: "identify-case", label: `Identify the ${set} case` },
      caveat: null,
    };
  }
  const c = getCase(label.id)!;
  const ok = input.attempts.filter((a) => a.caseId === c.id && a.status === "success").map((a) => a.durationMs);
  const recOk = input.recognition.filter((r) => r.caseId === c.id && r.correct).map((r) => r.durationMs);
  facts.push(`Case: ${c.name}.`);
  const drill: string[] = [];
  if (ok.length) drill.push(`execution ${formatDuration(mean(ok)! / 1000)} mean of ${plural(ok.length, "clean attempt")}`);
  if (recOk.length) drill.push(`recognition ${formatDuration(mean(recOk)! / 1000)} mean of ${plural(recOk.length, "correct answer")}`);
  facts.push(drill.length ? `Your ${c.name} drills: ${drill.join("; ")}.` : `No ${c.name} drill results yet.`);
  return {
    phase: id,
    facts,
    tip: ok.length
      ? `Drill ${c.name}. If the drills are quick but this stage was slow, rewatch it: the time may have gone on recognising the case, AUF or a regrip rather than the algorithm.`
      : `Drill ${c.name} a few times to get a time for the algorithm on its own. Then you can see how much of this stage was the algorithm.`,
    action: { kind: "drill", caseId: c.id, label: `Drill ${c.name}` },
    caveat: `Drill times start from a known case, so they don't add up to this stage time. The stage also includes recognising the case and any AUF. ${rewatch.label} to see where the time went.`,
  };
}
