/**
 * Minimal 3×3×3 facelet model used to render case diagrams.
 *
 * Every sticker has a 3D position (x, y, z ∈ {-1, 0, 1}) and an outward
 * normal. A move rotates the stickers of one or more layers by 90° about an
 * axis. Axes: +x = R, +y = U, +z = F. Its correctness is checked in tests
 * against cubing.js (an independent, maintained cube library).
 *
 * Supported notation: face turns (U D R L F B), slices (M E S), wide turns
 * (u d r l f b, or Rw-style), rotations (x y z), with suffixes ', 2, 2'.
 */

export type Face = "U" | "D" | "R" | "L" | "F" | "B";
export const FACES: readonly Face[] = ["U", "D", "R", "L", "F", "B"];

export type Vec = readonly [number, number, number];
export type Axis = 0 | 1 | 2;

interface Sticker {
  readonly pos: Vec;
  readonly normal: Vec;
  /** Face the sticker belonged to on the solved cube (its colour). */
  readonly color: Face;
}

export interface CubeState {
  readonly stickers: readonly Sticker[];
}

export const FACE_NORMALS: Record<Face, Vec> = {
  U: [0, 1, 0],
  D: [0, -1, 0],
  R: [1, 0, 0],
  L: [-1, 0, 0],
  F: [0, 0, 1],
  B: [0, 0, -1],
};

function solvedStickers(): Sticker[] {
  const out: Sticker[] = [];
  for (const face of FACES) {
    const n = FACE_NORMALS[face];
    const axis = n.findIndex((v) => v !== 0) as Axis;
    for (const a of [-1, 0, 1]) {
      for (const b of [-1, 0, 1]) {
        const pos: number[] = [0, 0, 0];
        pos[axis] = n[axis]!;
        const others = ([0, 1, 2] as Axis[]).filter((i) => i !== axis);
        pos[others[0]!] = a;
        pos[others[1]!] = b;
        out.push({ pos: pos as unknown as Vec, normal: n, color: face });
      }
    }
  }
  return out;
}

export function solvedCube(): CubeState {
  return { stickers: solvedStickers() };
}

/** Rotate v by quarterTurns × 90° counter-clockwise (right-hand rule) about axis. */
export function rotate(v: Vec, axis: Axis, quarterTurns: number): Vec {
  let [x, y, z] = v;
  const q = ((quarterTurns % 4) + 4) % 4;
  for (let i = 0; i < q; i++) {
    if (axis === 0) [y, z] = [-z, y];
    else if (axis === 1) [z, x] = [-x, z];
    else [x, y] = [-y, x];
  }
  return [x + 0, y + 0, z + 0];
}

export interface MoveDef {
  axis: Axis;
  /** Layers (coordinate values on the axis) affected. */
  layers: readonly number[];
  /** Quarter turns (right-hand rule) for the un-primed move. */
  dir: 1 | -1;
}

export const MOVE_DEFS: Record<string, MoveDef> = {
  R: { axis: 0, layers: [1], dir: -1 },
  L: { axis: 0, layers: [-1], dir: 1 },
  M: { axis: 0, layers: [0], dir: 1 },
  r: { axis: 0, layers: [1, 0], dir: -1 },
  l: { axis: 0, layers: [-1, 0], dir: 1 },
  x: { axis: 0, layers: [-1, 0, 1], dir: -1 },
  U: { axis: 1, layers: [1], dir: -1 },
  D: { axis: 1, layers: [-1], dir: 1 },
  E: { axis: 1, layers: [0], dir: 1 },
  u: { axis: 1, layers: [1, 0], dir: -1 },
  d: { axis: 1, layers: [-1, 0], dir: 1 },
  y: { axis: 1, layers: [-1, 0, 1], dir: -1 },
  F: { axis: 2, layers: [1], dir: -1 },
  B: { axis: 2, layers: [-1], dir: 1 },
  S: { axis: 2, layers: [0], dir: -1 },
  f: { axis: 2, layers: [1, 0], dir: -1 },
  b: { axis: 2, layers: [-1, 0], dir: 1 },
  z: { axis: 2, layers: [-1, 0, 1], dir: -1 },
};

export interface Move {
  /** Base move letter, e.g. "R", "M", "r", "y". */
  base: string;
  /** Clockwise quarter turns: 1, 2 or 3 (3 = prime). */
  amount: 1 | 2 | 3;
}

const TOKEN = /^([URFDLBMESxyzurfdlb])(w?)(2?)('?)(2?)$/;

/** Parse an algorithm string. Throws on any token it does not understand. */
export function parseAlg(alg: string): Move[] {
  const tokens = alg
    .replace(/[()]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  return tokens.map((tok) => {
    const m = TOKEN.exec(tok.replace(/’/g, "'"));
    if (!m) throw new Error(`Unsupported move token "${tok}"`);
    const [, letter, wide, two1, prime, two2] = m as unknown as string[];
    let base = letter!;
    if (wide) {
      if (!"URFDLB".includes(base)) throw new Error(`Unsupported wide move "${tok}"`);
      base = base.toLowerCase();
    }
    const double = Boolean(two1) || Boolean(two2);
    const amount: 1 | 2 | 3 = double ? 2 : prime ? 3 : 1;
    return { base, amount };
  });
}

export function formatMoves(moves: readonly Move[]): string {
  return moves
    .map((m) => m.base + (m.amount === 2 ? "2" : m.amount === 3 ? "'" : ""))
    .join(" ");
}

/** Inverse of an algorithm (reverse order, invert each move). */
export function invertAlg(alg: string): string {
  const moves = parseAlg(alg)
    .reverse()
    .map((m): Move => ({ base: m.base, amount: (m.amount === 2 ? 2 : 4 - m.amount) as 1 | 2 | 3 }));
  return formatMoves(moves);
}

export function applyMove(state: CubeState, move: Move): CubeState {
  const def = MOVE_DEFS[move.base];
  if (!def) throw new Error(`Unknown move ${move.base}`);
  const turns = def.dir * move.amount;
  return {
    stickers: state.stickers.map((s) =>
      def.layers.includes(s.pos[def.axis])
        ? { pos: rotate(s.pos, def.axis, turns), normal: rotate(s.normal, def.axis, turns), color: s.color }
        : s,
    ),
  };
}

export function applyAlg(state: CubeState, alg: string): CubeState {
  return parseAlg(alg).reduce(applyMove, state);
}

const key = (pos: Vec, normal: Vec) => `${pos.join(",")}|${normal.join(",")}`;

/** Colour of the sticker currently at the given position with the given outward normal. */
export function stickerAt(state: CubeState, pos: Vec, normal: Vec): Face {
  const k = key(pos, normal);
  const s = state.stickers.find((st) => key(st.pos, st.normal) === k);
  if (!s) throw new Error(`No sticker at ${k}`);
  return s.color;
}

/**
 * Facelet colours of one face as a 3×3 grid, in the conventional "unfolded net"
 * reading order: U is read with B at the top and F at the bottom; side faces
 * are read with U at the top.
 */
export function faceGrid(state: CubeState, face: Face): Face[][] {
  const grid: Face[][] = [];
  for (let row = 0; row < 3; row++) {
    const r: Face[] = [];
    for (let col = 0; col < 3; col++) {
      const a = col - 1; // left → right
      const b = row - 1; // top → bottom
      let pos: Vec;
      switch (face) {
        case "U": pos = [a, 1, b]; break;
        case "D": pos = [a, -1, -b]; break;
        case "F": pos = [a, -b, 1]; break;
        case "B": pos = [-a, -b, -1]; break;
        case "R": pos = [1, -b, -a]; break;
        case "L": pos = [-1, -b, a]; break;
      }
      r.push(stickerAt(state, pos, FACE_NORMALS[face]));
    }
    grid.push(r);
  }
  return grid;
}

export function isSolved(state: CubeState): boolean {
  return FACES.every((f) => faceGrid(state, f).flat().every((c) => c === faceGrid(state, f)[1]![1]));
}

/** True when every sticker is exactly where it started (stricter: no whole-cube rotation). */
export function isIdentity(state: CubeState): boolean {
  const solved = solvedCube();
  return solved.stickers.every((s) => stickerAt(state, s.pos, s.normal) === s.color);
}

/* ---------- Last-layer analysis (used for diagrams and verification) ---------- */

export type LLSlot = "UBL" | "UB" | "UBR" | "UR" | "UFR" | "UF" | "UFL" | "UL";

export const LL_SLOT_POS: Record<LLSlot, Vec> = {
  UBL: [-1, 1, -1],
  UB: [0, 1, -1],
  UBR: [1, 1, -1],
  UR: [1, 1, 0],
  UFR: [1, 1, 1],
  UF: [0, 1, 1],
  UFL: [-1, 1, 1],
  UL: [-1, 1, 0],
};
export const LL_CORNERS: readonly LLSlot[] = ["UBL", "UBR", "UFR", "UFL"];
export const LL_EDGES: readonly LLSlot[] = ["UB", "UR", "UF", "UL"];

function stickersOfCubie(state: CubeState, pos: Vec) {
  return state.stickers.filter((s) => s.pos.every((v, i) => v === pos[i]));
}

/** Sorted colour signature of the piece currently at a position. */
function pieceColors(state: CubeState, pos: Vec): string {
  return stickersOfCubie(state, pos)
    .map((s) => s.color)
    .sort()
    .join("");
}

/** The piece's home position on a solved cube (matched by colours). */
function homeOf(colors: string): Vec {
  const solved = solvedCube();
  const positions = new Set(solved.stickers.map((s) => s.pos.join(",")));
  for (const p of positions) {
    const pos = p.split(",").map(Number) as unknown as Vec;
    if (pieceColors(solved, pos) === colors) return pos;
  }
  throw new Error(`No home for ${colors}`);
}

export function centersHome(state: CubeState): boolean {
  return FACES.every((f) => stickerAt(state, FACE_NORMALS[f], FACE_NORMALS[f]) === f);
}

/** First two layers solved: every non-U-layer sticker is in its solved place. */
export function f2lSolved(state: CubeState): boolean {
  const solved = solvedCube();
  return solved.stickers
    .filter((s) => s.pos[1] !== 1)
    .every((s) => stickerAt(state, s.pos, s.normal) === s.color);
}

/** All U-layer pieces have their U-colour sticker facing up. */
export function lastLayerOriented(state: CubeState): boolean {
  return faceGrid(state, "U").flat().every((c) => c === "U");
}

/**
 * For each last-layer slot, the slot where the piece currently sitting there
 * belongs (its destination when the case is solved without AUF).
 */
export function lastLayerPermutation(state: CubeState): Record<LLSlot, LLSlot> {
  const out = {} as Record<LLSlot, LLSlot>;
  const slotByPos = new Map(Object.entries(LL_SLOT_POS).map(([slot, pos]) => [pos.join(","), slot as LLSlot]));
  for (const [slot, pos] of Object.entries(LL_SLOT_POS) as [LLSlot, Vec][]) {
    const home = homeOf(pieceColors(state, pos));
    const homeSlot = slotByPos.get(home.join(","));
    if (!homeSlot) throw new Error(`Piece at ${slot} does not belong to the last layer`);
    out[slot] = homeSlot;
  }
  return out;
}

/** Cycles (length ≥ 2) of the last-layer permutation, as lists of slots. */
export function permutationCycles(perm: Record<LLSlot, LLSlot>): LLSlot[][] {
  const seen = new Set<LLSlot>();
  const cycles: LLSlot[][] = [];
  for (const start of Object.keys(perm) as LLSlot[]) {
    if (seen.has(start)) continue;
    const cycle: LLSlot[] = [];
    let cur = start;
    while (!seen.has(cur)) {
      seen.add(cur);
      cycle.push(cur);
      cur = perm[cur];
    }
    if (cycle.length > 1) cycles.push(cycle);
  }
  return cycles;
}
