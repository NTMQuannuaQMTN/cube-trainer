/**
 * Scoring a reading against a labelled fixture. Shared by tier A (unit
 * tests, text) and tier B (browser test, images through the real scanner).
 *
 * Definitions (per fixture, summed per tier):
 * - exact: the best reading equals the truth move for move (no unreadable
 *   moves, nothing extra or missing). For "?" truths exact is impossible.
 * - per-move accuracy: correct positions / truth length, from an edit
 *   alignment (substitutions S, deletions D = truth moves not read,
 *   insertions I = read moves not in the truth). A "?" truth position
 *   counts as correct only when the reader flagged it and offered no move.
 * - flag precision: flagged moves that point at a real problem (a wrong
 *   read, unreadable input, or a missing move beside it) / all flagged moves. Flags on moves that were right are false
 *   alarms: they cost the person a look, never a wrong answer.
 * - silent wrong: a wrong read move (substituted or inserted) that is not
 *   flagged, or a missing move with neither neighbour flagged. Must be 0.
 * - silent wrong sequence: the reading differs from the truth and nothing at
 *   all (no move flag, no problem) says so.
 * - times (timed lists): a matched move whose time differs from the truth
 *   by more than 5 ms is a wrong time; unflagged, a silent wrong time (must
 *   be 0). A time that wasn't read at all is counted as missing.
 * - phase boundaries (labelled solves): the turn each milestone was reached
 *   on, read vs truth (moves), and its time (seconds) for timed lists.
 */
import { parseAlg } from "../../src/cube/cube";
import { traceSolve, type SolveMove } from "../../src/review/solveState";
import type { State } from "../../src/cube/facelets";
import { LABELLED_SOLVES, readLabels } from "../unit/fixtures/labelled-solves";

export interface ReadResult {
  /** Best reading per read move (null = no reading offered). */
  moves: (string | null)[];
  times: (number | null)[];
  /** 0-based indices of flagged moves. */
  flagged: number[];
  /** Whole-input problems reported. */
  problems: number;
}

export interface FixtureLike {
  id: string;
  kind: "scramble" | "moves";
  category: string;
  truth: string[];
  times?: number[];
  solve?: number;
  mustFlag: boolean;
}

export interface BoundaryScore {
  id: string;
  truthAt: number;
  readAt: number | null;
  errMoves: number | null;
  errSec: number | null;
}

export interface FixtureScore {
  id: string;
  kind: "scramble" | "moves";
  category: string;
  n: number;
  correct: number;
  S: number;
  D: number;
  I: number;
  exact: boolean;
  flaggedCount: number;
  flaggedWrong: number;
  wrongCount: number;
  silentWrong: number;
  silentSeq: boolean;
  timeWrong: number;
  timeSilent: number;
  timeMissing: number;
  anyFlag: boolean;
  mustFlagMissed: boolean;
  boundaries: BoundaryScore[];
  /** Short description of what went wrong, for the worst-case list. */
  detail: string;
}

type Op = { op: "match" | "sub"; t: number; r: number } | { op: "del"; t: number; r: number } | { op: "ins"; r: number };

const same = (truth: string, read: string | null) => (truth === "?" ? read === null : read !== null && truth === read);

/** Minimum-edit alignment of truth to read (ties prefer match/sub, then deletion). */
export function align(truth: readonly string[], read: readonly (string | null)[]): Op[] {
  const n = truth.length;
  const m = read.length;
  const d: number[][] = Array.from({ length: n + 1 }, (_, i) => Array.from({ length: m + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= n; i++)
    for (let j = 1; j <= m; j++) d[i]![j] = Math.min(d[i - 1]![j - 1]! + (same(truth[i - 1]!, read[j - 1]!) ? 0 : 1), d[i - 1]![j]! + 1, d[i]![j - 1]! + 1);
  const ops: Op[] = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && d[i]![j] === d[i - 1]![j - 1]! + (same(truth[i - 1]!, read[j - 1]!) ? 0 : 1)) {
      ops.push({ op: same(truth[i - 1]!, read[j - 1]!) ? "match" : "sub", t: i - 1, r: j - 1 });
      i--;
      j--;
    } else if (i > 0 && d[i]![j] === d[i - 1]![j]! + 1) {
      ops.push({ op: "del", t: i - 1, r: j });
      i--;
    } else {
      ops.push({ op: "ins", r: j - 1 });
      j--;
    }
  }
  return ops.reverse();
}

const toSolveMove = (m: string, t: number | null): SolveMove => {
  const move = parseAlg(m)[0]!;
  return { move, notation: m, t, rotation: "xyz".includes(move.base) };
};

export function scoreFixture(f: FixtureLike, r: ReadResult, start: State | null): FixtureScore {
  const flagged = new Set(r.flagged);
  const ops = align(f.truth, r.moves);
  let correct = 0;
  let S = 0;
  let D = 0;
  let I = 0;
  let wrongCount = 0;
  let silentWrong = 0;
  let flaggedWrong = 0;
  const wrongRead = new Set<number>();
  /** Flagged moves that point at a real problem: a wrong read, unreadable input, or a missing move next to it. */
  const truePos = new Set<number>();
  const notes: string[] = [];
  for (const o of ops) {
    if (o.op === "match") {
      if (f.truth[o.t] === "?") {
        if (flagged.has(o.r)) {
          correct++;
          truePos.add(o.r);
        } else {
          S++;
          wrongRead.add(o.r);
          notes.push(`#${o.r + 1} unreadable but not flagged`);
        }
      } else correct++;
    } else if (o.op === "sub") {
      S++;
      wrongRead.add(o.r);
      notes.push(`#${o.r + 1} ${f.truth[o.t]}→${r.moves[o.r] ?? "∅"}${flagged.has(o.r) ? " (flagged)" : " (SILENT)"}`);
    } else if (o.op === "ins") {
      I++;
      wrongRead.add(o.r);
      notes.push(`#${o.r + 1} extra ${r.moves[o.r] ?? "∅"}${flagged.has(o.r) ? " (flagged)" : " (SILENT)"}`);
    } else {
      D++;
      wrongCount++;
      const caught = flagged.has(o.r - 1) || flagged.has(o.r);
      if (!caught) silentWrong++;
      for (const k of [o.r - 1, o.r]) if (flagged.has(k)) truePos.add(k);
      notes.push(`missing ${f.truth[o.t]} before #${o.r + 1}${caught ? " (flagged nearby)" : " (SILENT)"}`);
    }
  }
  let timeWrong = 0;
  let timeSilent = 0;
  let timeMissing = 0;
  if (f.times) {
    for (const o of ops) {
      if (o.op !== "match" || f.truth[o.t] === "?") continue;
      const tr = r.times[o.r] ?? null;
      if (tr === null) timeMissing++;
      else if (Math.abs(tr - f.times[o.t]!) > 0.005) {
        timeWrong++;
        if (!flagged.has(o.r)) {
          timeSilent++;
          notes.push(`#${o.r + 1} time ${f.times[o.t]}→${tr} (SILENT)`);
        } else notes.push(`#${o.r + 1} time ${f.times[o.t]}→${tr} (flagged)`);
      }
    }
  }
  for (const k of wrongRead) {
    wrongCount++;
    if (flagged.has(k)) truePos.add(k);
    else silentWrong++;
  }
  flaggedWrong = truePos.size;
  const anyFlag = flagged.size > 0 || r.problems > 0;
  const exact = f.truth.every((t) => t !== "?") && r.moves.length === f.truth.length && r.moves.every((m, k) => m === f.truth[k]);
  const sequenceWrong = !exact;

  // Phase boundaries for labelled solves.
  const boundaries: BoundaryScore[] = [];
  if (f.kind === "moves" && f.solve !== undefined && start) {
    const { expected } = readLabels(LABELLED_SOLVES[f.solve]!.text, (l) => l.split(/\s+/).filter(Boolean).length);
    let reached: Record<string, number | null> | null = null;
    if (r.moves.length && r.moves.every((m) => m !== null)) {
      const tr = traceSolve(start, (r.moves as string[]).map((m, k) => toSolveMove(m, r.times[k] ?? null)));
      if (tr.ok) reached = tr.trace.reached as Record<string, number | null>;
    }
    for (const [id, at] of Object.entries(expected)) {
      const readAt = reached?.[id] ?? null;
      const tTruth = f.times ? f.times[at - 1]! : null;
      const tRead = readAt !== null && readAt >= 1 ? (r.times[readAt - 1] ?? null) : null;
      boundaries.push({ id, truthAt: at, readAt, errMoves: readAt === null ? null : Math.abs(readAt - at), errSec: tTruth !== null && tRead !== null ? Math.abs(tRead - tTruth) : null });
    }
  }

  return {
    id: f.id,
    kind: f.kind,
    category: f.category,
    n: f.truth.length,
    correct,
    S,
    D,
    I,
    exact,
    flaggedCount: flagged.size,
    flaggedWrong,
    wrongCount,
    silentWrong,
    silentSeq: (sequenceWrong || timeWrong > 0) && !anyFlag && f.truth.length + r.moves.length > 0,
    timeWrong,
    timeSilent,
    timeMissing,
    anyFlag,
    mustFlagMissed: f.mustFlag && !anyFlag,
    boundaries,
    detail: notes.join("; "),
  };
}

export interface Summary {
  fixtures: number;
  exact: number;
  movesTotal: number;
  correct: number;
  S: number;
  D: number;
  I: number;
  flagged: number;
  flaggedWrong: number;
  wrong: number;
  silentWrong: number;
  silentSeq: number;
  timeWrong: number;
  timeSilent: number;
  timeMissing: number;
  mustFlagMissed: number;
  boundaries: number;
  boundariesMissing: number;
  boundaryMovesMean: number | null;
  boundaryMovesWorst: number | null;
  boundarySecMean: number | null;
  boundarySecWorst: number | null;
}

export function summarise(scores: readonly FixtureScore[]): Summary {
  const sum = (f: (s: FixtureScore) => number) => scores.reduce((a, s) => a + f(s), 0);
  const b = scores.flatMap((s) => s.boundaries);
  const bm = b.map((x) => x.errMoves).filter((v): v is number => v !== null);
  const bs = b.map((x) => x.errSec).filter((v): v is number => v !== null);
  const mean = (v: number[]) => (v.length ? v.reduce((a, x) => a + x, 0) / v.length : null);
  return {
    fixtures: scores.length,
    exact: scores.filter((s) => s.exact).length,
    movesTotal: sum((s) => s.n),
    correct: sum((s) => s.correct),
    S: sum((s) => s.S),
    D: sum((s) => s.D),
    I: sum((s) => s.I),
    flagged: sum((s) => s.flaggedCount),
    flaggedWrong: sum((s) => s.flaggedWrong),
    wrong: sum((s) => s.wrongCount),
    silentWrong: sum((s) => s.silentWrong),
    silentSeq: scores.filter((s) => s.silentSeq).length,
    timeWrong: sum((s) => s.timeWrong),
    timeSilent: sum((s) => s.timeSilent),
    timeMissing: sum((s) => s.timeMissing),
    mustFlagMissed: scores.filter((s) => s.mustFlagMissed).length,
    boundaries: b.length,
    boundariesMissing: b.filter((x) => x.readAt === null).length,
    boundaryMovesMean: mean(bm),
    boundaryMovesWorst: bm.length ? Math.max(...bm) : null,
    boundarySecMean: mean(bs),
    boundarySecWorst: bs.length ? Math.max(...bs) : null,
  };
}

const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(1)}%` : "n/a");
const num = (v: number | null, d = 2) => (v === null ? "n/a" : v.toFixed(d));

/** A plain-text report: one block per kind, worst fixtures listed by id. */
export function report(title: string, scores: readonly FixtureScore[]): string {
  const out: string[] = [`## ${title}`];
  for (const kind of ["scramble", "moves"] as const) {
    const ks = scores.filter((s) => s.kind === kind);
    if (!ks.length) continue;
    const s = summarise(ks);
    out.push(
      `${kind === "scramble" ? "Scrambles" : "Move lists"}: ${s.fixtures} fixtures`,
      `  exact match: ${s.exact}/${s.fixtures} (${pct(s.exact, s.fixtures)})`,
      `  per-${kind === "scramble" ? "token" : "move"} accuracy: ${s.correct}/${s.movesTotal} (${pct(s.correct, s.movesTotal)}); substitutions ${s.S}, deletions ${s.D}, insertions ${s.I}`,
      `  flagged: ${s.flagged}; flag precision ${s.flaggedWrong}/${s.flagged} (${pct(s.flaggedWrong, s.flagged)}); wrong moves ${s.wrong}`,
      `  silent wrong: ${s.silentWrong} moves; silent wrong sequences: ${s.silentSeq}; must-flag fixtures with no flag: ${s.mustFlagMissed}`,
    );
    if (kind === "moves" && ks.some((x) => x.timeWrong + x.timeMissing > 0 || x.id.includes("timed"))) {
      out.push(`  times: wrong ${s.timeWrong} (silent ${s.timeSilent}), not read ${s.timeMissing}`);
    }
    if (kind === "moves" && s.boundaries) {
      out.push(
        `  phase boundaries: ${s.boundaries} labelled, ${s.boundariesMissing} not found; error in moves mean ${num(s.boundaryMovesMean)} worst ${num(s.boundaryMovesWorst, 0)}; in seconds (timed lists) mean ${num(s.boundarySecMean, 3)} worst ${num(s.boundarySecWorst, 3)}`,
      );
    }
    const cats = [...new Set(ks.map((x) => x.category))];
    for (const c of cats) {
      const cs = summarise(ks.filter((x) => x.category === c));
      out.push(
        `    [${c}] ${cs.fixtures} fixtures: exact ${cs.exact}, accuracy ${pct(cs.correct, cs.movesTotal)} (S${cs.S} D${cs.D} I${cs.I}), flagged ${cs.flagged} (precision ${pct(cs.flaggedWrong, cs.flagged)}), silent wrong ${cs.silentWrong}, must-flag missed ${cs.mustFlagMissed}` +
          (kind === "moves" && cs.boundaries ? `; boundaries ${cs.boundaries} (${cs.boundariesMissing} not found), moves mean ${num(cs.boundaryMovesMean)} worst ${num(cs.boundaryMovesWorst, 0)}, s mean ${num(cs.boundarySecMean, 3)} worst ${num(cs.boundarySecWorst, 3)}` : ""),
      );
    }
    const worst = [...ks]
      .filter((x) => !x.exact || x.silentWrong || x.timeWrong || x.mustFlagMissed)
      .sort((a, b) => b.silentWrong + b.timeSilent - (a.silentWrong + a.timeSilent) || Number(b.mustFlagMissed) - Number(a.mustFlagMissed) || b.S + b.D + b.I - (a.S + a.D + a.I))
      .slice(0, 8);
    if (worst.length) {
      out.push("  worst:");
      for (const w of worst) out.push(`    ${w.id} [${w.category}] S${w.S} D${w.D} I${w.I} flagged ${w.flaggedCount} silent ${w.silentWrong}${w.mustFlagMissed ? " MUST-FLAG MISSED" : ""}: ${w.detail || "(no move errors)"}`);
    }
  }
  return out.join("\n");
}
