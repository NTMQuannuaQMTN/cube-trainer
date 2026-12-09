import { invertAlg } from "../cube/cube";
import type { TrainingCase } from "./types";

/**
 * PLL cases available for drilling in this prototype.
 *
 * Algorithms are widely published standard community algorithms (they are
 * not generated). Each one is verified in tests/unit/pll-cases.test.ts with
 * two engines (this project's facelet model and cubing.js):
 *   - the setup leaves F2L solved and the last layer oriented,
 *   - the setup produces exactly `expectedCycles`,
 *   - the displayed algorithm (including any final AUF) returns the cube to solved,
 *   - an independent alternative algorithm solves the same state (up to AUF).
 *
 * Setups are the inverse of the displayed algorithm: a case setup for
 * practice, not an official competition scramble.
 */
function pll(
  c: Omit<TrainingCase, "set" | "setup"> & { setup?: undefined },
): TrainingCase {
  return { ...c, set: "PLL", setup: { moves: invertAlg(c.algorithm.moves), method: "inverse-of-algorithm" } };
}

export const PLL_CASES: readonly TrainingCase[] = [
  pll({
    id: "T",
    name: "T perm",
    summary: "Swaps the two right-hand corners and the left and right edges.",
    algorithm: { id: "pll-t-1", moves: "R U R' U' R' F R2 U' R' U' R U R' F'" },
    crossCheckAlgorithms: [],
    expectedCycles: [["UBR", "UFR"], ["UR", "UL"]],
  }),
  pll({
    id: "Jb",
    name: "Jb perm",
    summary: "Swaps the two right-hand corners and the right and front edges.",
    algorithm: {
      id: "pll-jb-1",
      moves: "R U R' F' R U R' U' R' F R2 U' R' U'",
      note: "The final U' is part of the algorithm: it aligns the last layer.",
    },
    crossCheckAlgorithms: ["R U2 R' U' R U2 L' U R' U' L"],
    expectedCycles: [["UBR", "UFR"], ["UR", "UF"]],
  }),
  pll({
    id: "Ua",
    name: "Ua perm",
    summary: "Cycles the right, left and front edges; the back edge and all corners stay put.",
    algorithm: { id: "pll-ua-1", moves: "R U' R U R U R U' R' U' R2" },
    crossCheckAlgorithms: ["M2 U M U2 M' U M2"],
    expectedCycles: [["UR", "UL", "UF"]],
  }),
  pll({
    id: "Ub",
    name: "Ub perm",
    summary: "Cycles the right, front and left edges the other way; the back edge and all corners stay put.",
    algorithm: { id: "pll-ub-1", moves: "R2 U R U R' U' R' U' R' U R'" },
    crossCheckAlgorithms: ["M2 U' M U2 M' U' M2"],
    expectedCycles: [["UR", "UF", "UL"]],
  }),
  pll({
    id: "H",
    name: "H perm",
    summary: "Swaps opposite edges in both directions; corners stay put.",
    algorithm: {
      id: "pll-h-1",
      moves: "M2 U M2 U2 M2 U M2",
      note: "M turns the middle layer in the same direction as L.",
    },
    crossCheckAlgorithms: ["R2 U2 R U2 R2 U2 R2 U2 R U2 R2"],
    expectedCycles: [["UB", "UF"], ["UR", "UL"]],
  }),
  pll({
    id: "Z",
    name: "Z perm",
    summary: "Swaps two pairs of neighbouring edges; corners stay put.",
    algorithm: {
      id: "pll-z-1",
      moves: "M' U M2 U M2 U M' U2 M2 U'",
      note: "M turns the middle layer in the same direction as L. The final U' aligns the last layer.",
    },
    crossCheckAlgorithms: ["R' U' R U' R U R U' R' U R U R2 U' R' U2"],
    expectedCycles: [["UB", "UR"], ["UF", "UL"]],
  }),
];

export const PLL_CASE_IDS = PLL_CASES.map((c) => c.id);

export function getCase(id: string): TrainingCase | undefined {
  return PLL_CASES.find((c) => c.id === id);
}

/**
 * All 21 PLL names, for the manual case selector in video review. Only the
 * cases in PLL_CASES have drills in this prototype.
 */
export const ALL_PLL_NAMES: readonly string[] = [
  "Aa", "Ab", "E", "F", "Ga", "Gb", "Gc", "Gd", "H", "Ja", "Jb",
  "Na", "Nb", "Ra", "Rb", "T", "Ua", "Ub", "V", "Y", "Z",
];

/** Manual PLL label for a reviewed solve. */
export type PllLabel =
  | { kind: "unknown" }
  | { kind: "skip" }
  | { kind: "case"; name: string };

export function pllLabelText(label: PllLabel): string {
  if (label.kind === "unknown") return "Unknown";
  if (label.kind === "skip") return "PLL skip";
  return `${label.name} perm`;
}
