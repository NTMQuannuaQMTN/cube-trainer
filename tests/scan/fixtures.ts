/**
 * Labelled fixtures for reading scrambles and move lists (scan / OCR / typing).
 *
 * FROZEN 2026-12-29, before the reader was written or tuned. Do not edit the
 * entries below to make a result look better. Cases added after a failure was
 * seen go in REGRESSION_CASES (category "regression") and are reported apart.
 *
 * Tier A — synthetic text: what an OCR pass or a person might produce, fed to
 * the text reader directly (no image). Every truth is known by construction.
 * Tier B — rendered images: see tests/scan/tier-b/manifest.json (rendered by
 * tests/scan/generate-tier-b.mjs from the same truths, then frozen as files).
 * Tier C — real labelled videos/photos: none supplied. Nothing here measures
 * real-world accuracy.
 *
 * Truth conventions: one entry per move, normalised (R, R', R2, r for Rw,
 * M, x, …). "?" marks a position where the input holds something that is
 * not a move and no move can honestly be recovered: the reader must flag it.
 */
import { LABELLED_SOLVES } from "../unit/fixtures/labelled-solves";

export type ScanKind = "scramble" | "moves";
export type ScanCategory = "clean" | "confusable" | "illegal" | "state" | "empty" | "regression";

export interface ScanFixture {
  id: string;
  kind: ScanKind;
  category: ScanCategory;
  note: string;
  /** The text as read or typed. */
  input: string;
  /** What was really meant, one normalised move per entry ("?" = unrecoverable). */
  truth: string[];
  /** True finishing time of each truth move (seconds), for timed move lists. */
  times?: number[];
  /**
   * Index into LABELLED_SOLVES. The solve's labelled start state is used as
   * the known scrambled cube (as if its scramble had been entered), and its
   * labelled phase boundaries are scored.
   */
  solve?: number;
  /** Must the reader raise at least one flag for this input? */
  mustFlag: boolean;
}

/** Scrambles: S1 from labelled solve 1, S2 from the browser test, S3–S8 seeded random-move (no same face twice). */
export const SCRAMBLES: readonly string[] = [
  "U B R2 D2 R2 D2 F' D2 B' F2 L' B' L' D2 R2 F' D'",
  "D2 F2 U' B2 R2 U F2 D' L2 U2 R' B' D' F' L' U F2 R' B U'",
  "B' U2 F R' L2 F L D2 R' B2 U2 B F D2 L' U' F' L2 D' F",
  "L2 B' F2 R' L U L' U2 L' D' R2 F2 U' B' L2 D' L' D2 F",
  "F' U2 D F B2 U2 R2 D2 B R' B L F R B2 R2 L F2 U' D R",
  "R L' B D2 L' D' R L2 U' R U' R' D' U L2 U B2 U' D",
  "B2 U2 R' F2 R' L2 U' R' U F' L B2 U2 B2 D' U R2 D' L",
  "D' L' F2 D F2 U B U2 D' B D F R2 U2 D2 R' D2 F D2 U2 R2",
];

const split = (s: string) => s.split(/\s+/).filter(Boolean);
const tokensOf = (solveText: string) => split(solveText.split("\n").map((l) => l.split("//")[0]).join(" "));
/** Lines of a labelled solve without the comments (as a move list is usually shown). */
export const moveLines = (solveText: string) => solveText.split("\n").map((l) => l.split("//")[0]!.trim());

/** Timestamps used for timed fixtures: 0.11 s a turn, 0.05 s a rotation, 0.4 s pause at each new line, from 2 s. */
export function solveTimes(solveText: string): number[] {
  let t = 2;
  const out: number[] = [];
  for (const line of moveLines(solveText)) {
    t += 0.4;
    for (const tok of split(line)) {
      t += /^[xyz]/.test(tok) ? 0.05 : 0.11;
      t = Math.round(t * 1000) / 1000;
      out.push(t);
    }
  }
  return out;
}

/** A labelled solve as a timed move list ("R@2.51 U@2.62 …"), one line per step. */
export function timedText(solveText: string): string {
  const times = solveTimes(solveText);
  let k = 0;
  return moveLines(solveText).map((line) => split(line).map((tok) => `${tok}@${times[k++]!.toFixed(2)}`).join(" ")).join("\n");
}

/** Replace the token at index i (0-based over the whole solve) with `by` (may be "" to delete, or several tokens). */
function corrupt(text: string, edits: { at: number; by: string }[]): string {
  let k = 0;
  const byAt = new Map(edits.map((e) => [e.at, e.by]));
  return moveLines(text)
    .map((line) =>
      split(line)
        .map((tok) => {
          const r = byAt.get(k++);
          return r === undefined ? tok : r;
        })
        .filter(Boolean)
        .join(" "),
    )
    .join("\n");
}

const S = SCRAMBLES;

/* ---------------- Scrambles ---------------- */

const SCRAMBLE_FIXTURES: ScanFixture[] = [
  { id: "A-scr-01", kind: "scramble", category: "clean", note: "plain single spaces", input: S[0]!, truth: split(S[0]!), mustFlag: false },
  { id: "A-scr-02", kind: "scramble", category: "clean", note: "curly quotes, backtick and prime sign for '", input: S[1]!.replace(/R'/g, "R’").replace(/B'/g, "B‘").replace(/D'/g, "D`").replace(/F'/g, "F′"), truth: split(S[1]!), mustFlag: false },
  { id: "A-scr-03", kind: "scramble", category: "clean", note: "extra spaces, a line break, brackets and commas", input: `  ${split(S[2]!).slice(0, 10).join("  ")}\n(${split(S[2]!).slice(10).join(", ")})  `, truth: split(S[2]!), mustFlag: false },
  { id: "A-scr-04", kind: "scramble", category: "clean", note: "no spaces at all (OCR dropped them)", input: split(S[3]!).join(""), truth: split(S[3]!), mustFlag: false },
  { id: "A-scr-05", kind: "scramble", category: "clean", note: "2' and '2 written for a half turn", input: S[4]!.replace("U2", "U2'").replace("B2", "B'2"), truth: split(S[4]!), mustFlag: false },
  { id: "A-scr-06", kind: "scramble", category: "confusable", note: "' read as 1 (R1 for R')", input: S[5]!.replace(/'/g, "1"), truth: split(S[5]!), mustFlag: true },
  { id: "A-scr-07", kind: "scramble", category: "confusable", note: "half-turn 2 split from its letter (U 2)", input: S[6]!.replace("U2", "U 2").replace("F2", "F 2"), truth: split(S[6]!), mustFlag: true },
  { id: "A-scr-08", kind: "scramble", category: "confusable", note: "lowercase letters (a wide turn in notation) where capitals were meant", input: S[7]!.replace("F2", "f2").replace("B ", "b ").replace("R'", "r'"), truth: split(S[7]!), mustFlag: true },
  { id: "A-scr-09", kind: "scramble", category: "confusable", note: "' read as | and as l", input: S[0]!.replace("F' D2", "F| D2").replace("L' B'", "Ll B'"), truth: split(S[0]!), mustFlag: true },
  { id: "A-scr-10", kind: "scramble", category: "confusable", note: "B read as 8", input: S[1]!.replace("B2", "82").replace("B U'", "8 U'"), truth: split(S[1]!), mustFlag: true },
  { id: "A-scr-11", kind: "scramble", category: "confusable", note: "2 read as Z", input: S[2]!.replace("U2", "UZ").replace("D2", "DZ"), truth: split(S[2]!), mustFlag: true },
  { id: "A-scr-12", kind: "scramble", category: "confusable", note: "R3 (three quarter turns) for R'", input: S[3]!.replace("R'", "R3"), truth: split(S[3]!), mustFlag: true },
  { id: "A-scr-13", kind: "scramble", category: "illegal", note: "wide turn Rw in a scramble", input: S[4]!.replace("R2", "Rw2"), truth: split(S[4]!).map((t, i) => (i === split(S[4]!).indexOf("R2") ? "?" : t)), mustFlag: true },
  { id: "A-scr-14", kind: "scramble", category: "illegal", note: "rotation x in a scramble", input: `x ${S[5]!}`, truth: ["?", ...split(S[5]!)], mustFlag: true },
  { id: "A-scr-15", kind: "scramble", category: "illegal", note: "slice M in a scramble", input: S[6]!.replace("F' L", "F' M L"), truth: (() => { const t = split(S[6]!); const i = t.indexOf("F'"); return [...t.slice(0, i + 1), "?", ...t.slice(i + 1)]; })(), mustFlag: true },
  { id: "A-scr-16", kind: "scramble", category: "illegal", note: "a character that is no move (Q) and a 4", input: S[7]!.replace("U B", "U Q").replace("R2 U2", "R4 U2"), truth: split(S[7]!).map((t, i, a) => (i === a.indexOf("B") || i === a.indexOf("R2") ? "?" : t)), mustFlag: true },
  { id: "A-scr-17", kind: "scramble", category: "state", note: "a move read twice (R R): official scrambles never turn a face twice in a row", input: S[0]!.replace("U B R2", "U U B R2"), truth: split(S[0]!), mustFlag: true },
  { id: "A-scr-18", kind: "scramble", category: "state", note: "a turn and its inverse side by side (F F')", input: S[1]!.replace("F2 U'", "F2 L L' U'"), truth: split(S[1]!), mustFlag: true },
  { id: "A-scr-19", kind: "scramble", category: "state", note: "moves that leave the cube solved", input: "R U R' U' U R U' R'", truth: split("R U R' U' U R U' R'"), mustFlag: true },
  { id: "A-scr-20", kind: "scramble", category: "empty", note: "empty", input: "", truth: [], mustFlag: true },
  { id: "A-scr-21", kind: "scramble", category: "empty", note: "only whitespace and punctuation", input: "  \n ( , ) \n ", truth: [], mustFlag: true },
];

/* ---------------- Move lists (the six labelled CFOP solves) ---------------- */

const L = LABELLED_SOLVES;
const T = (i: number) => tokensOf(L[i]!.text);
const lines = (i: number) => moveLines(L[i]!.text).join("\n");

const cleanMoves: ScanFixture[] = L.flatMap((s, i) => [
  { id: `A-mov-${i + 1}-clean`, kind: "moves" as const, category: "clean" as const, note: `labelled solve ${i + 1} (${s.name}), as written`, input: s.text, truth: T(i), solve: i, mustFlag: false },
  { id: `A-mov-${i + 1}-timed`, kind: "moves" as const, category: "clean" as const, note: `labelled solve ${i + 1}, every turn timed`, input: timedText(s.text), truth: T(i), times: solveTimes(s.text), solve: i, mustFlag: false },
]);

/** Index of the n-th token equal to `tok` in solve i. */
const nth = (i: number, tok: string, n = 0) => {
  let seen = 0;
  const all = T(i);
  for (let k = 0; k < all.length; k++) if (all[k] === tok && seen++ === n) return k;
  throw new Error(`no ${tok} #${n} in solve ${i}`);
};

const MOVE_FIXTURES: ScanFixture[] = [
  ...cleanMoves,
  { id: "A-mov-01", kind: "moves", category: "clean", note: "solve 2 with Fw for f and curly primes", input: lines(1).replace(/f/g, "Fw").replace(/'/g, "’"), truth: T(1), solve: 1, mustFlag: false },
  { id: "A-mov-02", kind: "moves", category: "confusable", note: "solve 1: two primes read as 1", input: corrupt(L[0]!.text, [{ at: nth(0, "R'", 0), by: "R1" }, { at: nth(0, "U'", 2), by: "U1" }]), truth: T(0), solve: 0, mustFlag: true },
  { id: "A-mov-03", kind: "moves", category: "confusable", note: "solve 3: a half turn split from its letter (U 2)", input: corrupt(L[2]!.text, [{ at: nth(2, "U2"), by: "U 2" }]), truth: T(2), solve: 2, mustFlag: true },
  { id: "A-mov-04", kind: "moves", category: "confusable", note: "solve 1: prime read as l (R l could also be R then a wide l)", input: corrupt(L[0]!.text, [{ at: nth(0, "L'", 0), by: "Ll" }]), truth: T(0), solve: 0, mustFlag: true },
  { id: "A-mov-05", kind: "moves", category: "confusable", note: "solve 4: R read as lowercase r (a wide turn): legal, caught only by the cube's state", input: corrupt(L[3]!.text, [{ at: nth(3, "R", 2), by: "r" }]), truth: T(3), solve: 3, mustFlag: true },
  { id: "A-mov-06", kind: "moves", category: "confusable", note: "solve 2: B read as 8 in a timed list", input: timedText(L[1]!.text).replace("B'@", "8'@"), truth: T(1), times: solveTimes(L[1]!.text), solve: 1, mustFlag: true },
  { id: "A-mov-07", kind: "moves", category: "illegal", note: "solve 3: a token that is no move (Q)", input: corrupt(L[2]!.text, [{ at: nth(2, "F2"), by: "Q" }]), truth: T(2).map((t, k) => (k === nth(2, "F2") ? "?" : t)), solve: 2, mustFlag: true },
  { id: "A-mov-08", kind: "moves", category: "illegal", note: "solve 5 timed: an unreadable time (R@3.x1)", input: (() => { const t = timedText(L[4]!.text).split(" "); t[6] = t[6]!.replace(/@.*/, "@3.x1"); return t.join(" "); })(), truth: T(4), times: solveTimes(L[4]!.text), solve: 4, mustFlag: true },
  { id: "A-mov-09", kind: "moves", category: "state", note: "solve 6 timed: two times swapped (time goes backwards)", input: (() => { const toks = timedText(L[5]!.text).replace(/\n/g, " \n ").split(" "); const idx = toks.map((t, i) => (t.includes("@") ? i : -1)).filter((i) => i >= 0); const a = idx[9]!, b = idx[10]!; const ta = toks[a]!.split("@")[1]!, tb = toks[b]!.split("@")[1]!; toks[a] = `${toks[a]!.split("@")[0]}@${tb}`; toks[b] = `${toks[b]!.split("@")[0]}@${ta}`; return toks.join(" ").replace(/ \n /g, "\n"); })(), truth: T(5), times: solveTimes(L[5]!.text), solve: 5, mustFlag: true },
  { id: "A-mov-10", kind: "moves", category: "state", note: "solve 1: one turn's direction wrong (U for U'), legal notation, cube ends unsolved", input: corrupt(L[0]!.text, [{ at: nth(0, "U'", 1), by: "U" }]), truth: T(0), solve: 0, mustFlag: true },
  { id: "A-mov-11", kind: "moves", category: "state", note: "solve 1: one turn missing", input: corrupt(L[0]!.text, [{ at: nth(0, "D2"), by: "" }]), truth: T(0), solve: 0, mustFlag: true },
  { id: "A-mov-12", kind: "moves", category: "state", note: "solve 1: one extra turn read in", input: corrupt(L[0]!.text, [{ at: nth(0, "F", 0), by: "F B" }]), truth: T(0), solve: 0, mustFlag: true },
  { id: "A-mov-13", kind: "moves", category: "state", note: "solve 1: extra turns after the cube is solved", input: `${lines(0)}\nR U`, truth: T(0), solve: 0, mustFlag: true },
  { id: "A-mov-14", kind: "moves", category: "state", note: "solve 1: two turns wrong (no single fix)", input: corrupt(L[0]!.text, [{ at: nth(0, "U'", 1), by: "U" }, { at: nth(0, "R2"), by: "R" }]), truth: T(0), solve: 0, mustFlag: true },
  { id: "A-mov-15", kind: "moves", category: "state", note: "solve 4: a turn read twice next to its inverse (L L')", input: corrupt(L[3]!.text, [{ at: nth(3, "L", 0), by: "L L' L" }]), truth: T(3), solve: 3, mustFlag: true },
  { id: "A-mov-16", kind: "moves", category: "empty", note: "empty", input: "", truth: [], mustFlag: true },
  { id: "A-mov-17", kind: "moves", category: "empty", note: "only comments", input: "// cross\n// f2l", truth: [], mustFlag: true },
];

export const TIER_A: readonly ScanFixture[] = [...SCRAMBLE_FIXTURES, ...MOVE_FIXTURES];

/** Cases added after a failure was seen while tuning. Reported separately; empty at freeze. */
export const REGRESSION_CASES: ScanFixture[] = [];
