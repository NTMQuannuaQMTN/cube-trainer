/**
 * Labelled CFOP solves for testing state-based phase detection.
 *
 * Each solve is written the way reconstructions are shared: one step per
 * line, moves then a `// label` comment. The scramble state is the inverse
 * of the whole solution, so the cube really does go cross → pairs → OLL →
 * PLL at the ends of those lines: the labels are true by construction, not
 * judged by eye. The pair inserts are written so each one leaves the cross
 * and the other slots alone (as real inserts do), and they still disturb
 * them for a turn or two mid-insert (as real inserts do too).
 *
 * Labels (several per line are allowed, comma-separated):
 *   inspection — no milestone (rotations before the first turn)
 *   cross, pair1, pair2, pair3, f2l, oll, end — milestones finished at the end of the line
 *
 * `scramble`, where given, was found by solving the start state with
 * min2phase (an independent solver) and inverting: an ordinary outer-turn
 * scramble, applied white on top and green in front, that gives that state.
 */

import { invertAlg } from "../../../src/cube/cube";
import { fromAlg, isIdentity, ROTATIONS } from "../../../src/cube/facelets";

export interface LabelledSolve {
  name: string;
  /** Expected cross colour (scramble orientation: white top, green front). */
  cross: "white" | "yellow" | "green" | "blue" | "red" | "orange";
  oll: string;
  pll: string;
  /** An outer-turn scramble giving the start state (see above). */
  scramble?: string;
  text: string;
}

export const LABELLED_SOLVES: readonly LabelledSolve[] = [
  {
    name: "white cross on the bottom, standard inserts, Sune and T perm",
    cross: "white",
    oll: "OLL-27",
    pll: "PLL-T",
    scramble: "U B R2 D2 R2 D2 F' D2 B' F2 L' B' L' D2 R2 F' D'",
    text: `x2 // inspection
F R' D2 L D' // cross
U R U' R' // pair1
U' L' U L // pair2
y U R' U' R // pair3
U R U' R' // f2l
R U R' U R U2 R' // oll
U R U R' U' R' F R2 U' R' U' R U R' F' U' // end`,
  },
  {
    name: "yellow cross (no rotation), y rotations between pairs, wide-move OLL, M-slice PLL",
    cross: "yellow",
    oll: "OLL-44",
    pll: "PLL-Ua",
    text: `R2 D' F B' D // cross
y' R U2 R' U' R U R' // pair1
y U R U' R' // pair2
U R' U' R // pair3
y2 U R U' R' // f2l
U2 f R U R' U' f' // oll
M2 U M U2 M' U M2 U2 // end`,
  },
  {
    name: "green cross (x' y), longer inserts, Sune-family OLL, Jb perm",
    cross: "green",
    oll: "OLL-26",
    pll: "PLL-Jb",
    text: `x' y // inspection
L' D R' D' F2 // cross
R U R' U' R U R' // pair1
U' L' U L // pair2
U' L U' L' U L U L' // pair3
y' U' L U L' // f2l
R U2 R' U' R U' R' // oll
U2 R U R' F' R U R' U' R' F R2 U' R' // end`,
  },
  {
    name: "XCross (cross and first pair on one turn), H OLL, Aa perm with x rotations",
    cross: "white",
    oll: "OLL-21",
    pll: "PLL-Aa",
    text: `x2 // inspection
F' L2 R U R' D // cross, pair1
U2 L' U L // pair2
y' U' L' U L // pair3
U R' U' R // f2l
R U2 R' U' R U R' U' R U' R' // oll
x R' U R' D2 R U' R' D2 R2 x' U // end`,
  },
  {
    name: "OLL skip (last layer already oriented after F2L), Y perm",
    cross: "white",
    oll: "skip",
    pll: "PLL-Y",
    text: `x2 // inspection
B D R' F D2 // cross
R U' R' // pair1
y U R U' R' // pair2
U R' U' R // pair3
U' L U L' // f2l, oll
F R U' R' U' R U R' F' R U R' U' R' F R F' U // end`,
  },
  {
    name: "PLL skip (solved after OLL and an adjustment), T-shape OLL",
    cross: "orange",
    oll: "OLL-33",
    pll: "skip",
    text: `z' // inspection
D2 F' L D B' // cross
U' R U R' // pair1
L' U2 L // pair2
U R' U R // pair3
y U R' U' R // f2l
R U R' U' R' F R F' // oll
U2 // end`,
  },
];

export interface Labelled {
  solution: string;
  /** Moves made when each milestone finished. */
  expected: Record<string, number>;
}

/**
 * The scrambled cube a solve starts from, held as scrambles are applied
 * (white top, green front): the inverse of the solution, preceded by the
 * whole-cube rotation that puts the centres home.
 */
export function startState(text: string): number[] {
  const inverse = invertAlg(text.split("\n").map((l) => l.split("//")[0]).join(" "));
  for (const rot of ROTATIONS) {
    const s = fromAlg(`${rot} ${inverse}`);
    if (isIdentity(s.filter((_, i) => i % 9 === 4).map((v) => (v - 4) / 9))) return s;
  }
  throw new Error("no rotation puts the centres home");
}

/** Split a labelled text into the solution and the expected milestone positions. */
export function readLabels(text: string, countMoves: (line: string) => number): Labelled {
  const expected: Record<string, number> = {};
  let count = 0;
  for (const line of text.split("\n")) {
    const [moves, label] = line.split("//");
    count += countMoves(moves!);
    for (const id of (label ?? "").split(",").map((s) => s.trim()).filter(Boolean)) {
      if (id !== "inspection") expected[id] = count;
    }
  }
  return { solution: text, expected };
}
