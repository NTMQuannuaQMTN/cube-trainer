/**
 * Checking read moves against the cube: which moves can't be right, and why.
 *
 * Flags name the move by its number (1-based, as people count) and say in
 * plain words what is wrong. Changes that would fix things are offered as
 * proposals showing the moves before and after; nothing is changed, dropped
 * or reordered until the person confirms a proposal.
 */
import { parseAlg, type Move } from "../cube/cube";
import { applyMoves, compose, fromAlg, ROTATIONS, SOLVED, type State } from "../cube/facelets";
import { findRepairs, notation, type MoveEdit } from "./solveState";
import { applyToTypedText, type ReadToken, type Resolution, type TextReading } from "./scanText";
import { SHORT_SCRAMBLE_MOVES } from "./scramble";

export type { MoveEdit } from "./solveState";

export interface MoveFlag {
  /** 0-based move index (shown as index + 1). */
  index: number;
  /** error: can't be used as it is; check: probably wrong, look before using. */
  severity: "error" | "check";
  reason: string;
}

export interface Proposal {
  id: string;
  /** "Change move 9 (U) to U'". */
  text: string;
  /** The moves around the change, before and after it. */
  before: string;
  after: string;
  edits: MoveEdit[];
  /** Moves it touches (0-based). */
  indices: number[];
}

export interface ReadingCheck {
  flags: MoveFlag[];
  /** Problems with the input as a whole (nothing read, a scramble that leaves the cube solved, no single fix …). */
  problems: { severity: "error" | "check"; text: string }[];
  proposals: Proposal[];
  /** Every flagged move (0-based). */
  flagged: Set<number>;
  /** Moves still unsure or invalid: the reading can't be used until the person decides them. */
  undecided: number;
}

const MAX_DOUBLE_SEARCH_MOVES = 150;

/** Solved, allowing for a whole-cube rotation. */
const ROTATION_STATES = ROTATIONS.map((r) => fromAlg(r));
const ROTATION_BY_CENTRES = new Map(ROTATION_STATES.map((s) => [`${s[4]},${s[13]}`, s]));
function solvedUpToRotation(s: State): boolean {
  const r = ROTATION_BY_CENTRES.get(`${s[4]},${s[13]}`);
  if (!r) return false;
  for (let i = 0; i < 54; i++) if (s[i] !== r[i]) return false;
  return true;
}

/** Is a∘b∘c (compose order) solved up to rotation? Checked without building the state, stopping at the first mismatch. */
function solvedThrough(a: State, b: State, c: State): boolean {
  const at = (k: number) => a[b[c[k]!]!]!;
  const r = ROTATION_BY_CENTRES.get(`${at(4)},${at(13)}`);
  if (!r) return false;
  for (let k = 0; k < 54; k++) if (at(k) !== r[k]) return false;
  return true;
}

const OUTER_TURNS: readonly Move[] = ["U", "D", "R", "L", "F", "B"].flatMap((base) => ([1, 2, 3] as const).map((amount) => ({ base, amount })));
const turnPerm = new Map(OUTER_TURNS.map((m) => [notation(m), applyMoves(SOLVED, [m])]));

const one = (m: string): Move => parseAlg(m)[0]!;
const label = (tok: ReadToken | undefined, i: number) => `move ${i + 1}${tok ? ` (${tok.raw})` : ""}`;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The moves around `at`, with an edit applied or not. */
function snippet(moves: readonly string[], edits: readonly MoveEdit[], apply: boolean): string {
  const lo = Math.max(0, Math.min(...edits.map((e) => e.index)) - 3);
  const hi = Math.min(moves.length, Math.max(...edits.map((e) => e.index + (e.kind === "delete" ? e.count : 1))) + 3);
  let list = moves.slice(lo, hi).map((m) => m);
  if (apply) {
    // Apply from the right so indices stay valid.
    for (const e of [...edits].sort((a, b) => b.index - a.index)) {
      const k = e.index - lo;
      if (e.kind === "change") list[k] = `[${e.move}]`;
      else if (e.kind === "delete") list = [...list.slice(0, k), ...list.slice(k + e.count)];
      else list = [...list.slice(0, k), `[${e.move}]`, ...list.slice(k)];
    }
  }
  return `${lo > 0 ? "… " : ""}${list.join(" ") || "(nothing)"}${hi < moves.length ? " …" : ""}`;
}

function proposal(moves: readonly string[], text: string, edits: MoveEdit[]): Proposal {
  const indices = edits.flatMap((e) => (e.kind === "delete" ? Array.from({ length: e.count }, (_, k) => e.index + k) : [e.index]));
  return { id: JSON.stringify(edits), text, before: snippet(moves, edits, false), after: snippet(moves, edits, true), edits, indices };
}

/**
 * Check a reading. `start` is the scrambled cube the moves begin from (move
 * lists only); without it the moves can't be checked against the cube.
 */
export function checkReading(reading: TextReading, start: State | null = null): ReadingCheck {
  const toks = reading.tokens;
  const flags: MoveFlag[] = [];
  const problems: ReadingCheck["problems"] = [];
  const proposals: Proposal[] = [];
  const isScramble = reading.context === "scramble";

  for (const t of toks) {
    if (t.status !== "ok") flags.push({ index: t.index, severity: t.status === "invalid" ? "error" : "check", reason: t.reasons.join(" ") });
  }
  if (!toks.length) {
    problems.push({ severity: "error", text: isScramble ? "No moves were read. Enter the scramble, for example R U2 F' L D2 …" : "No moves were read. Enter the moves of your solve, for example x2 D R' F … (one step per line is fine)." });
  }
  const moves = toks.map((t) => t.move);
  const readable = moves.every((m): m is string => m !== null);

  // Neighbouring turns of one face.
  for (let i = 1; i < toks.length; i++) {
    const a = moves[i - 1];
    const b = moves[i];
    if (!a || !b || a[0] !== b[0]) continue;
    const ma = one(a);
    const mb = one(b);
    const cancels = (ma.amount + mb.amount) % 4 === 0;
    if (isScramble) {
      const reason = `${cap(label(toks[i - 1], i - 1))} and ${label(toks[i], i)} both turn ${a[0]}: official scrambles never turn the same face twice in a row, so one may have been read twice${cancels ? " (and together they undo each other)" : ""}.`;
      flags.push({ index: i - 1, severity: "check", reason }, { index: i, severity: "check", reason });
      const ms = moves as string[];
      proposals.push(proposal(ms, `Remove move ${i + 1} (${b}): it was read twice`, [{ kind: "delete", index: i, count: 1 }]));
      if (cancels) proposals.push(proposal(ms, `Remove moves ${i} and ${i + 1} (${a} ${b}): they undo each other`, [{ kind: "delete", index: i - 1, count: 2 }]));
      else {
        const merged = notation({ base: ma.base, amount: ((ma.amount + mb.amount) % 4) as 1 | 2 | 3 });
        proposals.push(proposal(ms, `Make moves ${i} and ${i + 1} one turn (${merged})`, [{ kind: "change", index: i - 1, move: merged }, { kind: "delete", index: i, count: 1 }]));
      }
    } else if (cancels && toks[i - 1]!.line === toks[i]!.line) {
      // A run of one face's turns containing a cancellation, within one line: flag the whole run.
      // (Across lines it's normal: one step's last turn is often undone by the next step's first.)
      let lo = i - 1;
      let hi = i;
      while (lo > 0 && moves[lo - 1]?.[0] === a[0] && toks[lo - 1]!.line === toks[i]!.line) lo--;
      while (hi + 1 < toks.length && moves[hi + 1]?.[0] === a[0] && toks[hi + 1]!.line === toks[i]!.line) hi++;
      const reason = `${cap(label(toks[i], i))} undoes ${label(toks[i - 1], i - 1)} straight away: check neither was read twice.`;
      for (let k = lo; k <= hi; k++) flags.push({ index: k, severity: "check", reason });
      proposals.push(proposal(moves as string[], `Remove moves ${i} and ${i + 1} (${a} ${b}): they undo each other`, [{ kind: "delete", index: i - 1, count: 2 }]));
    }
  }

  if (isScramble) {
    if (readable && toks.length) {
      const s = fromAlg((moves as string[]).join(" "));
      if (solvedUpToRotation(s)) problems.push({ severity: "error", text: "These moves leave the cube solved, so they can't be the scramble." });
      else if (toks.length < SHORT_SCRAMBLE_MOVES) problems.push({ severity: "check", text: `Only ${toks.length} moves: official scrambles are about 20. Check nothing is missing.` });
    }
  } else {
    // Times must not go backwards.
    let prev: { t: number; i: number } | null = null;
    for (const t of toks) {
      if (t.t === null) continue;
      if (prev && t.t < prev.t) {
        const reason = `The time on ${label(t, t.index)} (${t.t.toFixed(2)} s) is earlier than on ${label(toks[prev.i], prev.i)} (${prev.t.toFixed(2)} s): times can't go backwards, so one of them is misread.`;
        flags.push({ index: prev.i, severity: "error", reason }, { index: t.index, severity: "error", reason });
      }
      prev = { t: t.t, i: t.index };
    }
    if (!readable && toks.length) {
      const k = moves.findIndex((m) => m === null);
      problems.push({ severity: "check", text: `Move ${k + 1} can't be read yet, so the moves can't be checked against the cube past it.` });
    } else if (toks.length && start) {
      checkAgainstCube(start, moves as string[], toks, flags, problems, proposals);
    } else if (toks.length && !start) {
      problems.push({ severity: "check", text: "No scramble, so these moves can't be checked against the cube: only how they are written was checked." });
    }
  }

  const flagged = new Set(flags.map((f) => f.index));
  return { flags: mergeFlags(flags), problems, proposals, flagged, undecided: toks.filter((t) => t.status !== "ok").length };
}

function mergeFlags(flags: MoveFlag[]): MoveFlag[] {
  const by = new Map<number, MoveFlag>();
  for (const f of flags) {
    const old = by.get(f.index);
    if (!old) by.set(f.index, { ...f });
    else {
      if (!old.reason.includes(f.reason)) old.reason = `${old.reason} ${f.reason}`;
      if (f.severity === "error") old.severity = "error";
    }
  }
  return [...by.values()].sort((a, b) => a.index - b.index);
}

function checkAgainstCube(start: State, moves: string[], toks: ReadToken[], flags: MoveFlag[], problems: ReadingCheck["problems"], proposals: Proposal[]) {
  const list = moves.map(one);
  const states: State[] = [start];
  for (const m of list) states.push(applyMoves(states[states.length - 1]!, [m]));
  const n = list.length;
  // Solved before the end, and more turns after it.
  const solvedAt = states.findIndex((s) => solvedUpToRotation(s));
  if (solvedAt >= 0 && solvedAt < n && list.slice(solvedAt).some((m) => !"xyz".includes(m.base))) {
    for (let k = solvedAt; k < n; k++) flags.push({ index: k, severity: "check", reason: `The cube was already solved after move ${solvedAt}, so ${label(toks[k], k)} comes after the solve.` });
    proposals.push(proposal(moves, `Remove move${n - solvedAt > 1 ? `s ${solvedAt + 1}–${n}` : ` ${n}`} (after the cube was solved)`, [{ kind: "delete", index: solvedAt, count: n - solvedAt }]));
    return;
  }
  if (solvedUpToRotation(states[n]!)) return;
  const repairs = findRepairs(start, list);
  if (repairs.length) {
    for (const r of repairs) {
      const e = r.edit;
      proposals.push(proposal(moves, r.text, [e]));
      const reason =
        e.kind === "change"
          ? `After these moves the cube isn't solved; with ${label(toks[e.index], e.index)} as ${e.move} instead, it is. It may be misread.`
          : e.kind === "delete"
            ? `After these moves the cube isn't solved; without ${label(toks[e.index], e.index)}, it is. It may have been read in by mistake.`
            : `After these moves the cube isn't solved; with ${e.move} inserted ${e.index < n ? `before move ${e.index + 1}` : "at the end"}, it is. A turn may be missing here.`;
      for (const k of e.kind === "insert" ? [e.index - 1, e.index].filter((k) => k >= 0 && k < n) : [e.index]) flags.push({ index: k, severity: "error", reason });
    }
    return;
  }
  const doubles = moves.length <= MAX_DOUBLE_SEARCH_MOVES ? findDoubleChanges(start, list) : [];
  if (doubles.length) {
    for (const [i, a, j, b] of doubles) {
      proposals.push(proposal(moves, `Change move ${i + 1} (${moves[i]}) to ${a} and move ${j + 1} (${moves[j]}) to ${b}`, [{ kind: "change", index: i, move: a }, { kind: "change", index: j, move: b }]));
      const reason = `After these moves the cube isn't solved; changing ${label(toks[i], i)} to ${a} and ${label(toks[j], j)} to ${b} solves it. Both may be misread.`;
      flags.push({ index: i, severity: "error", reason }, { index: j, severity: "error", reason });
    }
    return;
  }
  problems.push({ severity: "error", text: "After these moves the cube isn't solved, and no change of one or two turns fixes it. Check the scramble, then the moves against the video." });
}

const MAX_DOUBLES = 4;

/** Pairs of changed outer turns that make the moves solve the cube (when no single change does). */
function findDoubleChanges(start: State, moves: readonly Move[]): [number, string, number, string][] {
  const n = moves.length;
  const prefix: State[] = [start];
  for (const m of moves) prefix.push(applyMoves(prefix[prefix.length - 1]!, [m]));
  const step = moves.map((m) => applyMoves(SOLVED, [m]));
  const suffix: State[] = new Array(n + 1);
  suffix[n] = SOLVED;
  for (let i = n - 1; i >= 0; i--) suffix[i] = compose(step[i]!, suffix[i + 1]!);
  const out: [number, string, number, string][] = [];
  for (let i = 0; i < n; i++) {
    for (const [ca, pa] of turnPerm) {
      if (ca === notation(moves[i]!)) continue;
      let s = compose(prefix[i]!, pa);
      for (let j = i + 1; j < n; j++) {
        for (const [cb, pb] of turnPerm) {
          if (cb === notation(moves[j]!)) continue;
          if (solvedThrough(s, pb, suffix[j + 1]!)) {
            out.push([i, ca, j, cb]);
            if (out.length >= MAX_DOUBLES) return out;
          }
        }
        s = compose(s, step[j]!);
      }
    }
  }
  return out;
}

/**
 * Apply a confirmed proposal to typed text in place (comments, lines and
 * times are kept; a changed turn keeps its @time; an inserted one has none).
 */
export function applyProposal(text: string, reading: TextReading, p: Proposal): string {
  const decisions = new Map<number, Resolution>();
  const inserts: { at: number; move: string }[] = [];
  for (const e of p.edits) {
    if (e.kind === "change") decisions.set(e.index, { kind: "use", text: e.move });
    else if (e.kind === "delete") for (let k = 0; k < e.count; k++) decisions.set(e.index + k, { kind: "use", text: "" });
    else inserts.push({ at: e.index, move: e.move });
  }
  let out = text;
  // Inserts first, from the right, at token starts (or the end), then the in-place edits on a fresh reading.
  for (const ins of inserts.sort((a, b) => b.at - a.at)) {
    const tok = reading.tokens[ins.at];
    if (tok?.span) out = `${out.slice(0, tok.span[0])}${ins.move} ${out.slice(tok.span[0])}`;
    else {
      const last = reading.tokens[reading.tokens.length - 1];
      const end = last?.span ? last.span[1] : out.length;
      out = `${out.slice(0, end)} ${ins.move}${out.slice(end)}`;
    }
  }
  if (!decisions.size) return out;
  if (inserts.length) throw new Error("A proposal mixes inserts with other edits");
  return applyToTypedText(out, reading, decisions);
}
