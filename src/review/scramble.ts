/**
 * Scrambles typed in for a reviewed solve.
 *
 * Official 3×3 scrambles use outer face turns only (U D R L F B, with ' or 2)
 * and are applied with white on top and green in front, so anything else (wide
 * turns, slices, rotations) is rejected with a clear message rather than
 * silently accepted.
 */
import { colorMapFor, COLOR_HEX, type ColorMap, type Orientation } from "../cube/colors";
import { colorAt, FACE_ORDER, fromAlg, isIdentity, type State } from "../cube/facelets";
import type { Face } from "../cube/cube";

export const MAX_SCRAMBLE_MOVES = 50;
/** Official 3×3 scrambles are about 17–21 moves; fewer than this is unusual. */
export const SHORT_SCRAMBLE_MOVES = 15;

/** The orientation a scramble is applied in (WCA regulation 4d1). */
export const SCRAMBLE_ORIENTATION: Orientation = { top: "white", front: "green" };
export const SCRAMBLE_COLORS: ColorMap = colorMapFor(SCRAMBLE_ORIENTATION);

const FACE_TOKEN = /^([URFDLB])(2'|'2|2|')?$/;

export type ScrambleCheck =
  | { ok: true; scramble: string; moves: number; state: number[]; short: boolean }
  | { ok: false; message: string };

/** Check and normalise a typed scramble: "r u2 R’" is not accepted, "R  U2' F’" becomes "R U2 F'". */
export function checkScramble(text: string): ScrambleCheck {
  const tokens = text
    .replace(/[’‘`´]/g, "'")
    .replace(/[(),;]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return { ok: false, message: "Enter the scramble, for example R U2 F' L D2 …" };
  const out: string[] = [];
  for (const tok of tokens) {
    const m = FACE_TOKEN.exec(tok);
    if (!m) return { ok: false, message: `"${tok}" isn't a face turn. ${hintFor(tok)}` };
    const suffix = m[2] === "'" ? "'" : m[2] ? "2" : "";
    out.push(m[1] + suffix);
  }
  if (out.length > MAX_SCRAMBLE_MOVES) return { ok: false, message: `That's ${out.length} moves — scrambles are at most ${MAX_SCRAMBLE_MOVES}.` };
  const scramble = out.join(" ");
  const state = fromAlg(scramble);
  if (isIdentity(state)) return { ok: false, message: "Those moves leave the cube solved, so it can't be the scramble." };
  return { ok: true, scramble, moves: out.length, state, short: out.length < SHORT_SCRAMBLE_MOVES };
}

function hintFor(tok: string): string {
  if (/^[urfdlb]/.test(tok)) return "Use capital letters: R, U, F, L, D, B.";
  if (/^[URFDLB]w/i.test(tok)) return "Scrambles for 3×3 don't use wide turns.";
  if (/^[MES]/.test(tok)) return "Scrambles for 3×3 don't use slice turns.";
  if (/^[xyz]/i.test(tok)) return "Scrambles don't include cube rotations.";
  return "Use U, D, R, L, F or B, optionally followed by ' or 2.";
}

/** Stored values are trusted only if they are already in normal form. */
export function isStoredScramble(v: unknown): v is string {
  if (typeof v !== "string") return false;
  const c = checkScramble(v);
  return c.ok && c.scramble === v;
}

/** Net layout: U above F; L F R B across; D below F (each face 3×3). */
export const NET_POSITION: Record<Face, [col: number, row: number]> = {
  U: [1, 0], L: [0, 1], F: [1, 1], R: [2, 1], B: [3, 1], D: [1, 2],
};

export interface NetCell {
  face: Face;
  /** Row and column within the whole 12×9 net. */
  row: number;
  col: number;
  color: string;
  hex: string;
}

/**
 * Every sticker of a state laid out as a net. Facelet i of face f is row
 * ⌊i/3⌋, column i mod 3 of that face as drawn: U with the back edge at the top,
 * D with the front edge at the top, side faces with U at the top (see facelets.ts).
 */
export function netCells(state: State, colors: ColorMap = SCRAMBLE_COLORS): NetCell[] {
  return FACE_ORDER.flatMap((face, f) => {
    const [fc, fr] = NET_POSITION[face];
    return Array.from({ length: 9 }, (_, k) => {
      const color = colors[colorAt(state, f * 9 + k)];
      return { face, row: fr * 3 + Math.floor(k / 3), col: fc * 3 + (k % 3), color, hex: COLOR_HEX[color] };
    });
  });
}
