/**
 * Fast facelet engine. A state is an array of 54 numbers: entry i is the
 * index of the solved-cube facelet that now sits at position i. Positions use
 * the standard Kociemba order U, R, F, D, L, B (9 each), read the same way as
 * `faceGrid` in cube.ts (U with B at the top; D with F at the top; side faces
 * with U at the top).
 *
 * Move tables are derived from the sticker model in cube.ts (which is checked
 * against cubing.js in tests), so both engines always agree.
 */
import { FACE_NORMALS, MOVE_DEFS, parseAlg, rotate, type Face, type Move, type Vec } from "./cube";

export type State = readonly number[];

export const FACE_ORDER: readonly Face[] = ["U", "R", "F", "D", "L", "B"];

interface FaceletGeom {
  face: Face;
  pos: Vec;
  normal: Vec;
}

function geomOf(face: Face, row: number, col: number): Vec {
  const a = col - 1;
  const b = row - 1;
  switch (face) {
    case "U": return [a, 1, b];
    case "D": return [a, -1, -b];
    case "F": return [a, -b, 1];
    case "B": return [-a, -b, -1];
    case "R": return [1, -b, -a];
    case "L": return [-1, -b, a];
  }
}

export const GEOMETRY: readonly FaceletGeom[] = FACE_ORDER.flatMap((face) =>
  Array.from({ length: 9 }, (_, i) => ({ face, pos: geomOf(face, Math.floor(i / 3), i % 3), normal: FACE_NORMALS[face] })),
);

const keyOf = (pos: Vec, normal: Vec) => `${pos.join(",")}|${normal.join(",")}`;
const INDEX_BY_KEY = new Map(GEOMETRY.map((g, i) => [keyOf(g.pos, g.normal), i]));

/** For each base move: src[i] = the position whose facelet moves to i after one turn. */
const MOVE_SRC: Record<string, number[]> = {};
for (const [base, def] of Object.entries(MOVE_DEFS)) {
  const src = new Array<number>(54);
  GEOMETRY.forEach((g, i) => {
    if (!def.layers.includes(g.pos[def.axis])) {
      src[i] = i;
      return;
    }
    const to = INDEX_BY_KEY.get(keyOf(rotate(g.pos, def.axis, def.dir), rotate(g.normal, def.axis, def.dir)));
    if (to === undefined) throw new Error("bad move table");
    src[to] = i;
  });
  MOVE_SRC[base] = src;
}

export const SOLVED: State = Array.from({ length: 54 }, (_, i) => i);

export function applyMoves(state: State, moves: readonly Move[]): number[] {
  let cur = [...state];
  for (const m of moves) {
    const src = MOVE_SRC[m.base];
    if (!src) throw new Error(`Unknown move ${m.base}`);
    for (let k = 0; k < m.amount; k++) {
      const next = new Array<number>(54);
      for (let i = 0; i < 54; i++) next[i] = cur[src[i]!]!;
      cur = next;
    }
  }
  return cur;
}

export function apply(state: State, alg: string): number[] {
  return applyMoves(state, parseAlg(alg));
}

export const fromAlg = (alg: string): number[] => apply(SOLVED, alg);

/** `prefix` then `state`: the result of applying state's moves to the cube `prefix`. */
export function compose(prefix: State, state: State): number[] {
  return state.map((s) => prefix[s]!);
}

/** Colour (face letter of the solved cube) of the facelet at position i. */
export const colorAt = (state: State, i: number): Face => FACE_ORDER[Math.floor(state[i]! / 9)]!;

/** 54-letter facelet string in URFDLB order (the format min2phase expects). */
export function toFaceletString(state: State): string {
  return state.map((_, i) => colorAt(state, i)).join("");
}

export const isIdentity = (state: State) => state.every((v, i) => v === i);

const CENTERS = [4, 13, 22, 31, 40, 49];
/** The 24 whole-cube rotations, as move strings ("" is the identity). */
export const ROTATIONS: readonly string[] = ["", "y", "y2", "y'"].flatMap((y) =>
  ["", "x", "x2", "x'", "z", "z'"].map((r) => `${r} ${y}`.trim()),
);

/**
 * Undo any whole-cube rotation so the centres are home. Returns null if no
 * rotation does that (e.g. an unbalanced slice move moved the centres).
 */
export function normalizeRotation(state: State): number[] | null {
  if (CENTERS.every((c) => state[c] === c)) return [...state];
  for (const rot of ROTATIONS) {
    const s = apply(state, rot);
    if (CENTERS.every((c) => s[c] === c)) return s;
  }
  return null;
}

/* ---------------- Last-layer facelets ---------------- */

/** Top view: U face (0–8), then back (left→right), front (left→right), left (back→front), right (back→front). */
export const TOP_VIEW = {
  u: [0, 1, 2, 3, 4, 5, 6, 7, 8],
  back: [47, 46, 45],
  front: [18, 19, 20],
  left: [36, 37, 38],
  right: [11, 10, 9],
} as const;
const TOP21 = [...TOP_VIEW.u, ...TOP_VIEW.back, ...TOP_VIEW.front, ...TOP_VIEW.left, ...TOP_VIEW.right];
/** The 12 side stickers of the last layer (back, right, front, left order around the cube). */
const SIDE12 = [45, 46, 47, 9, 10, 11, 18, 19, 20, 36, 37, 38];

const NON_U_LAYER = GEOMETRY.map((g, i) => (g.pos[1] !== 1 ? i : -1)).filter((i) => i >= 0);

export const f2lSolved = (state: State) => NON_U_LAYER.every((i) => state[i] === i);
export const llOriented = (state: State) => TOP_VIEW.u.every((i) => colorAt(state, i) === "U");

const U_POW = [SOLVED, fromAlg("U"), fromAlg("U2"), fromAlg("U'")];

/** Which of the 21 top-view stickers show the U colour, as a 21-character 0/1 string. */
export function orientationMask(state: State): string {
  return TOP21.map((i) => (colorAt(state, i) === "U" ? "1" : "0")).join("");
}

/** OLL class key: the orientation pattern, minimised over the four U turns. */
export function ollKey(state: State): string {
  return U_POW.map((u) => orientationMask(compose(state, u))).sort()[0]!;
}

/** Number of distinct orientation patterns in the case's class (1, 2 or 4). */
export function ollOrbitSize(state: State): number {
  return new Set(U_POW.map((u) => orientationMask(compose(state, u)))).size;
}

function sideColors(state: State): string {
  return SIDE12.map((i) => colorAt(state, i)).join("");
}

function pllVariants(state: State): string[] {
  const out: string[] = [];
  for (const pre of U_POW) for (const post of U_POW) out.push(sideColors(compose(post, compose(state, pre))));
  return out;
}

/**
 * PLL class key: side colours minimised over turning the top layer before
 * the algorithm (pre-AUF) and after it (post-AUF). Only meaningful when F2L
 * is solved and the last layer is oriented.
 */
export function pllKey(state: State): string {
  return pllVariants(state).sort()[0]!;
}

export function pllOrbitSize(state: State): number {
  return new Set(pllVariants(state)).size;
}

/* Last-layer permutation structure (for group checks and descriptions). */
export type Slot = "UBL" | "UB" | "UBR" | "UR" | "UFR" | "UF" | "UFL" | "UL";
const CORNER_U: Record<string, Slot> = { 0: "UBL", 2: "UBR", 8: "UFR", 6: "UFL" };
const EDGE_U: Record<string, Slot> = { 1: "UB", 5: "UR", 7: "UF", 3: "UL" };
const CORNER_FACELETS: Partial<Record<Slot, readonly number[]>> = {
  UBL: [0, 36, 47], UBR: [2, 45, 11], UFR: [8, 9, 20], UFL: [6, 18, 38],
};
const EDGE_FACELETS: Partial<Record<Slot, readonly number[]>> = {
  UB: [1, 46], UR: [5, 10], UF: [7, 19], UL: [3, 37],
};
export const CORNER_SLOTS: readonly Slot[] = ["UBL", "UBR", "UFR", "UFL"];
export const EDGE_SLOTS: readonly Slot[] = ["UB", "UR", "UF", "UL"];

/**
 * For each last-layer slot, the slot the piece sitting there belongs to.
 * Requires F2L solved; orientation is ignored.
 */
export function llPermutation(state: State): Record<Slot, Slot> {
  const out = {} as Record<Slot, Slot>;
  for (const slot of CORNER_SLOTS) {
    const home = CORNER_FACELETS[slot]!.map((i) => state[i]!).map((v) => CORNER_U[v]).find(Boolean);
    if (!home) throw new Error("corner outside last layer");
    out[slot] = home;
  }
  for (const slot of EDGE_SLOTS) {
    const home = EDGE_FACELETS[slot]!.map((i) => state[i]!).map((v) => EDGE_U[v]).find(Boolean);
    if (!home) throw new Error("edge outside last layer");
    out[slot] = home;
  }
  return out;
}

export function cyclesOf(perm: Record<Slot, Slot>): Slot[][] {
  const seen = new Set<Slot>();
  const out: Slot[][] = [];
  for (const start of [...CORNER_SLOTS, ...EDGE_SLOTS]) {
    if (seen.has(start)) continue;
    const cycle: Slot[] = [];
    let cur = start;
    while (!seen.has(cur)) {
      seen.add(cur);
      cycle.push(cur);
      cur = perm[cur];
    }
    if (cycle.length > 1) out.push(cycle);
  }
  return out;
}

/**
 * The same case with the top layer's target relabelled by 0–3 quarter turns
 * (an adjustment after the algorithm), choosing the version with the fewest
 * pieces moving. Used to draw permutation arrows the conventional way.
 */
export function bestPostAuf(state: State): { auf: number; state: number[] } {
  let best = { auf: 0, state: [...state], moved: Infinity };
  U_POW.forEach((u, k) => {
    const s = compose(u, state);
    const moved = cyclesOf(llPermutation(s)).flat().length;
    if (moved < best.moved) best = { auf: k, state: s, moved };
  });
  return { auf: best.auf, state: best.state };
}
