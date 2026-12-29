/**
 * Phase boundaries from the cube's state, not from how the video moves.
 *
 * Given where the cube started (the scramble) and the turns of the solve, the
 * cube is replayed one turn at a time. After every turn we check, from the
 * stickers alone, how far the solve has got:
 *
 *   cross → cross + 1…4 F2L pairs (= F2L) → last layer oriented (OLL) → solved.
 *
 * Each milestone ends at the first turn that reaches it after the previous
 * milestone. "First reached" (rather than "held until the next step") is
 * deliberate: an ordinary insert such as R U R' briefly takes a cross edge
 * and any pair on that side out of place, so they are rarely held.
 *
 * Everything is checked relative to the centres, so rotations (x y z), wide
 * turns and slices are fine, and the cross may be any colour: the cross face
 * is the one whose F2L is finished first.
 *
 * Moves can carry the time they finished on the video ("R@3.21"). With times,
 * each boundary is the time of the turn that completed it, so the marks are
 * exact; without, the result still says which turn ended each step and which
 * OLL and PLL came up.
 */
import { invertAlg, parseAlg, type Face, type Move } from "../cube/cube";
import {
  applyMoves,
  colorAt,
  compose,
  FACE_ORDER,
  fromAlg,
  GEOMETRY,
  isIdentity,
  normalizeRotation,
  ROTATIONS,
  SOLVED,
  type State,
} from "../cube/facelets";
import type { StickerColor } from "../cube/colors";
import { readLastLayer, type CaseLabel } from "../training/cases";
import { parseTimeInput, type BoundaryId, type Markers, type Skips } from "./markers";
import { SCRAMBLE_COLORS } from "./scramble";

/* ---------------- Parsing a typed solution ---------------- */

export interface SolveMove {
  move: Move;
  /** The token as normalised notation ("R'", "Rw2" → "r2"). */
  notation: string;
  /** When the turn finished, in seconds of video time; null if not given. */
  t: number | null;
  /** Whole-cube rotations (x y z) change no piece and take little time. */
  rotation: boolean;
}

export type SolutionParse =
  | { ok: true; moves: SolveMove[]; timed: number }
  | { ok: false; message: string };

export const MAX_SOLUTION_MOVES = 300;
export const MAX_SOLUTION_CHARS = 6000;

/** Stored solutions are kept as typed (even half-finished ones); only the size is limited. */
export function isStoredSolution(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0 && v.length <= MAX_SOLUTION_CHARS;
}

const ROTATION_BASES = new Set(["x", "y", "z"]);

/**
 * Read a solution as typed: moves in any common notation (R U' r M2 x y2 Rw'),
 * each optionally followed by @time (seconds of video time when the turn
 * finished, e.g. R@3.21 or R@0:03.21). Text after // on a line is a comment,
 * so labelled reconstructions can be pasted as they are. Brackets are ignored.
 */
export function parseSolution(text: string): SolutionParse {
  if (text.length > MAX_SOLUTION_CHARS) return { ok: false, message: `That's over ${MAX_SOLUTION_CHARS} characters — paste just this solve.` };
  const moves: SolveMove[] = [];
  let timed = 0;
  let lastT = -Infinity;
  const lines = text.replace(/[’‘`´]/g, "'").split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.replace(/\/\/.*$/, "").replace(/[()[\]{},;]/g, " ");
    for (const tok of line.split(/\s+/).filter(Boolean)) {
      const at = tok.indexOf("@");
      const body = at >= 0 ? tok.slice(0, at) : tok;
      let move: Move;
      try {
        const parsed = parseAlg(body);
        if (parsed.length !== 1) throw new Error("not one move");
        move = parsed[0]!;
      } catch {
        return { ok: false, message: `"${tok}" isn't a move. Use turns like R U' F2, wide turns like Rw or r, slices M E S, or rotations x y z, optionally with @time.` };
      }
      let t: number | null = null;
      if (at >= 0) {
        t = parseTimeInput(tok.slice(at + 1));
        if (t === null) return { ok: false, message: `"${tok}": the time after @ should be seconds of video time, like R@3.21.` };
        if (t < lastT) return { ok: false, message: `"${tok}": times must not go backwards (the turn before was at ${lastT.toFixed(2)} s).` };
        lastT = t;
        timed++;
      }
      moves.push({ move, notation: notation(move), t, rotation: ROTATION_BASES.has(move.base) });
      if (moves.length > MAX_SOLUTION_MOVES) return { ok: false, message: `That's over ${MAX_SOLUTION_MOVES} moves — paste just this solve.` };
    }
  }
  if (!moves.length) return { ok: false, message: "Enter the moves of your solve, for example x2 D R' F … (one step per line is fine)." };
  return { ok: true, moves, timed };
}

export function notation(m: Move): string {
  return m.base + (m.amount === 2 ? "2" : m.amount === 3 ? "'" : "");
}

/* ---------------- Piece geometry per cross face ---------------- */

const FACE_INDEX: Record<Face, number> = { U: 0, R: 1, F: 2, D: 3, L: 4, B: 5 };
const OPPOSITE: Record<Face, Face> = { U: "D", D: "U", R: "L", L: "R", F: "B", B: "F" };
const AXIS_OF: Record<Face, { axis: 0 | 1 | 2; value: number }> = {
  U: { axis: 1, value: 1 }, D: { axis: 1, value: -1 },
  R: { axis: 0, value: 1 }, L: { axis: 0, value: -1 },
  F: { axis: 2, value: 1 }, B: { axis: 2, value: -1 },
};

/** Facelet indices of every non-centre piece, keyed by its position. */
const PIECES: number[][] = (() => {
  const byPos = new Map<string, number[]>();
  GEOMETRY.forEach((g, i) => {
    if (g.pos.filter((v) => v !== 0).length < 2) return; // centre
    const k = g.pos.join(",");
    byPos.set(k, [...(byPos.get(k) ?? []), i]);
  });
  return [...byPos.values()];
})();
const posOf = (piece: number[]) => GEOMETRY[piece[0]!]!.pos;
const inLayer = (piece: number[], f: Face) => posOf(piece)[AXIS_OF[f].axis] === AXIS_OF[f].value;
const isEdge = (piece: number[]) => piece.length === 2;

interface FaceGeometry {
  face: Face;
  crossEdges: number[][];
  /** The four F2L slots: corner in the cross layer plus the middle-layer edge beside it. */
  slots: number[][][];
  /** Facelets of the last layer's face (opposite the cross). */
  lastFace: number[];
}

const FACE_GEOMETRY: Record<Face, FaceGeometry> = Object.fromEntries(
  FACE_ORDER.map((f) => {
    const { axis } = AXIS_OF[f];
    const crossEdges = PIECES.filter((p) => isEdge(p) && inLayer(p, f));
    const corners = PIECES.filter((p) => !isEdge(p) && inLayer(p, f));
    const slots = corners.map((c) => {
      const cp = posOf(c);
      const edge = PIECES.find((p) => isEdge(p) && posOf(p)[axis] === 0 && posOf(p).every((v, i) => i === axis || v === cp[i]))!;
      return [c, edge];
    });
    const o = FACE_INDEX[OPPOSITE[f]];
    return [f, { face: f, crossEdges, slots, lastFace: Array.from({ length: 9 }, (_, k) => o * 9 + k) }];
  }),
) as Record<Face, FaceGeometry>;

const pieceSolved = (s: State, piece: number[]) => piece.every((i) => s[i] === i);

/** Which of the four F2L slots around cross face f are solved (centres home). */
export function slotsSolved(s: State, f: Face): boolean[] {
  return FACE_GEOMETRY[f].slots.map((slot) => slot.every((p) => pieceSolved(s, p)));
}

/**
 * How far a solve on cross face f has got, for a state with centres home:
 * 0 no cross; 1 cross; 2–4 cross and 1–3 pairs; 5 F2L; 6 F2L and the last
 * layer oriented (OLL done); 7 solved.
 */
export function levelOf(s: State, f: Face): number {
  const g = FACE_GEOMETRY[f];
  if (!g.crossEdges.every((p) => pieceSolved(s, p))) return 0;
  const pairs = g.slots.filter((slot) => slot.every((p) => pieceSolved(s, p))).length;
  if (pairs < 4) return 1 + pairs;
  const last = OPPOSITE[f];
  if (!g.lastFace.every((i) => colorAt(s, i) === last)) return 5;
  return isIdentity(s) ? 7 : 6;
}

/** Boundaries in milestone order: level k is reached at boundary MILESTONES[k-1]. */
export const MILESTONES: readonly BoundaryId[] = ["cross", "pair1", "pair2", "pair3", "f2l", "oll", "end"];

/* ---------------- Tracking a solve ---------------- */

export type StepId = "cross" | "pair1" | "pair2" | "pair3" | "pair4" | "oll" | "pll";
export const STEP_LABELS: Record<StepId, string> = {
  cross: "Cross", pair1: "F2L pair 1", pair2: "F2L pair 2", pair3: "F2L pair 3", pair4: "F2L pair 4", oll: "OLL", pll: "PLL",
};
const STEP_IDS: readonly StepId[] = ["cross", "pair1", "pair2", "pair3", "pair4", "oll", "pll"];

export interface StepResult {
  id: StepId;
  /** Moves of this step: indices [from, to) into the solution. */
  from: number;
  to: number;
  /** Turns, not counting rotations. */
  turns: number;
}

/** One change to a move list, by 0-based move index (insert puts the move before `index`; index = length appends). */
export type MoveEdit =
  | { kind: "change"; index: number; move: string }
  | { kind: "delete"; index: number; count: number }
  | { kind: "insert"; index: number; move: string };

export interface Repair {
  /** Human description: "move 23: U → U'", "delete move 12 (R)", "insert R' before move 5". */
  text: string;
  moves: string;
  /** The same change, for showing and (after the person confirms it) applying. */
  edit: MoveEdit;
}

export interface SolveTrace {
  /** Where the start state came from. */
  start: "scramble" | "inferred";
  moves: SolveMove[];
  /** Level after 0, 1, …, n moves on the cross face (empty when there is no cross face). */
  levels: number[];
  crossFace: Face | null;
  crossColor: StickerColor | null;
  /**
   * Per milestone (cross, pair1, pair2, pair3, f2l, oll, end): how many moves
   * had been made when it was first reached, or null if it never was.
   */
  reached: Record<BoundaryId, number | null>;
  steps: StepResult[];
  /** Cases read from the cube when each step began; "unknown" if F2L/OLL was never reached. */
  oll: CaseLabel;
  pll: CaseLabel;
  solvedAtEnd: boolean;
  /** Single-move fixes that would make the moves solve the cube (only when it ends unsolved). */
  repairs: Repair[];
}

export type TraceResult =
  | { ok: true; trace: SolveTrace }
  | { ok: false; message: string };

/**
 * Replay a solve. `scrambleState` is the state after the scramble (facelets
 * model, scramble orientation); pass null when the scramble isn't known: the
 * start is then inferred from the moves, assuming the solve ended solved.
 */
export function traceSolve(scrambleState: State | null, moves: readonly SolveMove[]): TraceResult {
  if (!moves.length) return { ok: false, message: "No moves to follow." };
  const turnList = moves.map((m) => m.move);
  const start: State = scrambleState ?? applyMoves(SOLVED, invertMoves(turnList));
  const states: State[] = [start];
  for (const m of turnList) states.push(applyMoves(states[states.length - 1]!, [m]));
  const normal = states.map((s) => normalizeRotation(s));

  // Level per face per state; choose the face whose F2L (then 3, 2, 1 pairs, cross) comes first.
  let best: { face: Face; levels: number[]; reached: (number | null)[] } | null = null;
  for (const f of FACE_ORDER) {
    const levels = normal.map((s) => (s ? levelOf(s, f) : 0));
    const reached = firstReached(levels);
    if (!best || earlier(reached, best.reached)) best = { face: f, levels, reached };
  }
  const solvedAtEnd = Boolean(normal[normal.length - 1] && isIdentity(normal[normal.length - 1]!));
  const { face, levels, reached } = best!;
  const hasCross = reached[0] !== null;
  const reachedRec = Object.fromEntries(MILESTONES.map((b, k) => [b, reached[k] ?? null])) as Record<BoundaryId, number | null>;

  const steps: StepResult[] = [];
  let prev = 0;
  for (let k = 0; k < STEP_IDS.length; k++) {
    const to = reached[k];
    if (to === null || to === undefined) break;
    steps.push({ id: STEP_IDS[k]!, from: prev, to, turns: moves.slice(prev, to).filter((m) => !m.rotation).length });
    prev = to;
  }

  const f2lAt = reachedRec.f2l;
  const ollAt = reachedRec.oll;
  const oll = f2lAt === null ? unknown() : lastLayerCase(normal[f2lAt], face, "OLL");
  const pll = ollAt === null ? unknown() : lastLayerCase(normal[ollAt], face, "PLL");

  return {
    ok: true,
    trace: {
      start: scrambleState ? "scramble" : "inferred",
      moves: [...moves],
      levels: hasCross ? levels : [],
      crossFace: hasCross ? face : null,
      crossColor: hasCross ? SCRAMBLE_COLORS[face] : null,
      reached: reachedRec,
      steps,
      oll,
      pll,
      solvedAtEnd,
      repairs: scrambleState && !solvedAtEnd ? findRepairs(start, turnList) : [],
    },
  };
}

const unknown = (): CaseLabel => ({ kind: "unknown" });

function invertMoves(moves: readonly Move[]): Move[] {
  return [...moves].reverse().map((m) => ({ base: m.base, amount: (m.amount === 2 ? 2 : 4 - m.amount) as 1 | 2 | 3 }));
}

/** First index reaching each level 1…7, each at or after the previous one. */
export function firstReached(levels: readonly number[]): (number | null)[] {
  const out: (number | null)[] = [];
  let from = 0;
  for (let k = 1; k <= 7; k++) {
    let found: number | null = null;
    for (let i = from; i < levels.length; i++) {
      if (levels[i]! >= k) {
        found = i;
        break;
      }
    }
    out.push(found);
    if (found === null) {
      while (out.length < 7) out.push(null);
      break;
    }
    from = found;
  }
  return out;
}

/** Is `a` a better cross-face candidate than `b`? Compare F2L, then 3/2/1 pairs, then cross (earlier wins). */
function earlier(a: (number | null)[], b: (number | null)[]): boolean {
  for (const k of [4, 3, 2, 1, 0]) {
    const x = a[k] ?? Infinity;
    const y = b[k] ?? Infinity;
    if (x !== y) return x < y;
  }
  return false;
}

/* ---------------- Reading the OLL / PLL case ---------------- */

/** For each face, the rotation that takes it to D (so the last layer is on U), as conjugation. */
const ROTATION_TO_D: Record<Face, { r: State; rInv: State }> = Object.fromEntries(
  FACE_ORDER.map((f): [Face, { r: State; rInv: State }] => {
    const target = fromAlg("D").join();
    const turn = fromAlg(f);
    for (const rot of ROTATIONS) {
      const r = fromAlg(rot);
      const rInv = fromAlg(invertAlg(rot));
      if (conjugate(turn, r, rInv).join() === target) return [f, { r, rInv }];
    }
    throw new Error(`No rotation takes ${f} to D`);
  }),
) as Record<Face, { r: State; rInv: State }>;

/** The same cube with its colours relabelled by a whole-cube rotation (centres stay home). */
function conjugate(s: State, r: State, rInv: State): number[] {
  return compose(compose(rInv, s), r);
}

function lastLayerCase(s: State | null | undefined, face: Face, set: "OLL" | "PLL"): CaseLabel {
  if (!s) return unknown();
  const { r, rInv } = ROTATION_TO_D[face];
  const reading = readLastLayer(conjugate(s, r, rInv));
  if (reading.kind === "f2l-broken") return unknown();
  if (set === "OLL") {
    if (reading.kind === "oll") return { kind: "case", id: reading.case.id };
    return { kind: "skip" };
  }
  if (reading.kind === "pll") return { kind: "case", id: reading.case.id };
  if (reading.kind === "solved") return { kind: "skip" };
  return unknown();
}

/* ---------------- Typos: one-move repairs ---------------- */

const OUTER_TURNS: readonly Move[] = ["U", "D", "R", "L", "F", "B"].flatMap((base) => ([1, 2, 3] as const).map((amount) => ({ base, amount })));
const MAX_REPAIRS = 4;

/**
 * Single edits to the moves (change one turn, delete one, or insert one outer
 * turn) after which the cube ends solved. Most typing slips are one of these.
 */
export function findRepairs(start: State, moves: readonly Move[]): Repair[] {
  const n = moves.length;
  const prefix: State[] = [start];
  for (const m of moves) prefix.push(applyMoves(prefix[prefix.length - 1]!, [m]));
  // suffix[i] = permutation of moves i…n-1, applied after a state with compose().
  const suffix: State[] = new Array(n + 1);
  suffix[n] = SOLVED;
  for (let i = n - 1; i >= 0; i--) suffix[i] = compose(applyMoves(SOLVED, [moves[i]!]), suffix[i + 1]!);
  const solved = (s: State) => {
    const norm = normalizeRotation(s);
    return norm !== null && isIdentity(norm);
  };
  const out: Repair[] = [];
  const seen = new Set<string>();
  const add = (list: Move[], text: string, edit: MoveEdit) => {
    const key = list.map(notation).join(" ");
    if (seen.has(key) || out.length >= MAX_REPAIRS) return;
    seen.add(key);
    out.push({ text, moves: key, edit });
  };
  const turnOf = (m: Move) => applyMoves(SOLVED, [m]);
  for (let i = 0; i < n && out.length < MAX_REPAIRS; i++) {
    const m = moves[i]!;
    // Change move i.
    for (const c of OUTER_TURNS) {
      if (c.base === m.base && c.amount === m.amount) continue;
      if (solved(compose(compose(prefix[i]!, turnOf(c)), suffix[i + 1]!))) {
        add([...moves.slice(0, i), c, ...moves.slice(i + 1)], `move ${i + 1}: ${notation(m)} → ${notation(c)}`, { kind: "change", index: i, move: notation(c) });
      }
    }
    // Delete move i.
    if (solved(compose(prefix[i]!, suffix[i + 1]!))) add([...moves.slice(0, i), ...moves.slice(i + 1)], `delete move ${i + 1} (${notation(m)})`, { kind: "delete", index: i, count: 1 });
  }
  for (let i = 0; i <= n && out.length < MAX_REPAIRS; i++) {
    for (const c of OUTER_TURNS) {
      if (solved(compose(compose(prefix[i]!, turnOf(c)), suffix[i]!))) {
        add([...moves.slice(0, i), c, ...moves.slice(i)], i < n ? `insert ${notation(c)} before move ${i + 1}` : `add ${notation(c)} at the end`, { kind: "insert", index: i, move: notation(c) });
      }
    }
  }
  return out;
}

/* ---------------- From a trace to review marks ---------------- */

export interface MarksFromMoves {
  /** Boundary times from timed moves (only boundaries whose completing turn has a time). */
  markers: Markers;
  skips: Skips;
  oll: CaseLabel;
  pll: CaseLabel;
  /** Milestones reached but with no time (the completing turn has none). */
  untimed: BoundaryId[];
  /** Plain-language notes: pairs finished together, a cross already solved, etc. */
  notes: string[];
}

/** Time of the turn that made `count` moves (count ≥ 1). */
const timeAfter = (moves: readonly SolveMove[], count: number) => (count >= 1 ? moves[count - 1]!.t : null);

/**
 * Marks implied by a trace. Boundaries reached on the same turn as the next
 * one are left out (marks must increase): an XCross leaves pair 1 out, a
 * multislot the earlier pair; an OLL or PLL that took no turns becomes a skip.
 */
export function marksFromTrace(trace: SolveTrace): MarksFromMoves {
  const r = trace.reached;
  const markers: Markers = {};
  const untimed: BoundaryId[] = [];
  const notes: string[] = [];
  const skips: Skips = {
    oll: r.f2l !== null && r.oll !== null && r.oll === r.f2l,
    // A PLL skip may still need a final adjustment (U, U2, U'): the case reads as a skip either way.
    pll: r.oll !== null && r.end !== null && trace.pll.kind === "skip",
  };
  const put = (id: BoundaryId, count: number | null) => {
    if (count === null) return;
    const t = timeAfter(trace.moves, count);
    if (t === null) untimed.push(id);
    else markers[id] = t;
  };
  if (r.cross === 0) notes.push("The cross was already solved before the first move, so it has no mark.");
  else put("cross", r.cross);
  // Pairs: only those finished strictly between the previous boundary and F2L.
  let prev = r.cross;
  const pairIds: BoundaryId[] = ["pair1", "pair2", "pair3"];
  pairIds.forEach((id, k) => {
    const at = r[id];
    if (at === null) return;
    const next = k < 2 ? r[pairIds[k + 1]!] : r.f2l;
    if (at === prev) {
      notes.push(`Pair ${k + 1} finished on the same turn as ${k === 0 ? "the cross (XCross)" : `pair ${k}`}, so it has no separate mark.`);
      return;
    }
    if (next !== null && at === next) {
      notes.push(`Pair ${k + 1} finished on the same turn as ${next === r.f2l ? "the last pair" : `pair ${k + 2}`}, so it has no separate mark.`);
      return;
    }
    put(id, at);
    prev = at;
  });
  put("f2l", r.f2l);
  // With a PLL skip the review copies "solve complete" from "OLL complete", so OLL's mark goes
  // on the turn that solved the cube: any final adjustment counts in OLL and the total stays exact.
  if (!skips.oll) put("oll", skips.pll ? r.end : r.oll);
  else if (skips.pll && r.end !== r.f2l) put("f2l", r.end);
  if (!skips.pll) put("end", r.end);
  if (skips.oll) notes.push("OLL skip: the last layer was already oriented when F2L finished.");
  if (skips.pll) {
    const adjust = r.end! > r.oll! ? ` Only ${trace.moves.slice(r.oll!, r.end!).map((m) => m.notation).join(" ")} was needed at the end; it's counted in ${skips.oll ? "F2L" : "OLL"} so the total stays exact.` : "";
    notes.push(`PLL skip: the cube was solved straight after OLL.${adjust}`);
  }
  return { markers, skips, oll: trace.oll, pll: trace.pll, untimed: [...new Set(untimed)], notes };
}

/**
 * Where each step usually ends as a fraction of the solve, from this solve's
 * turn counts. Used to steer motion suggestions when the turns have no times.
 */
export function moveFractions(trace: SolveTrace): Partial<Record<BoundaryId, number>> {
  const end = trace.reached.end;
  if (end === null) return {};
  const turnsBefore = (count: number) => trace.moves.slice(0, count).filter((m) => !m.rotation).length;
  const total = turnsBefore(end);
  if (total === 0) return {};
  const out: Partial<Record<BoundaryId, number>> = {};
  for (const id of ["cross", "pair1", "pair2", "pair3", "f2l", "oll"] as const) {
    const at = trace.reached[id];
    if (at !== null) out[id] = turnsBefore(at) / total;
  }
  return out;
}

/* ---------------- One call for the review page ---------------- */

export type SolutionReading =
  | { kind: "none" }
  | { kind: "unreadable"; message: string }
  | { kind: "traced"; trace: SolveTrace; marks: MarksFromMoves; timed: number };

/** Parse and follow a review's typed solution from its scramble (or from the moves alone). */
export function readSolution(scrambleState: State | null, solution: string | undefined): SolutionReading {
  if (!solution?.trim()) return { kind: "none" };
  const p = parseSolution(solution);
  if (!p.ok) return { kind: "unreadable", message: p.message };
  const r = traceSolve(scrambleState, p.moves);
  if (!r.ok) return { kind: "unreadable", message: r.message };
  return { kind: "traced", trace: r.trace, marks: marksFromTrace(r.trace), timed: p.timed };
}

const PHASE_MARKS: readonly BoundaryId[] = ["cross", "pair1", "pair2", "pair3", "f2l", "oll", "end"];

/**
 * A review's marks with the move-derived ones put in: every boundary from the
 * cross to the end is replaced (left empty where the moves give no time, so
 * an old mark can't contradict them); the solve start stays as marked.
 */
export function mergeMoveMarks(current: Markers, marks: MarksFromMoves): Markers {
  const out: Markers = {};
  if (current.start !== undefined) out.start = current.start;
  for (const id of PHASE_MARKS) if (marks.markers[id] !== undefined) out[id] = marks.markers[id];
  return out;
}
