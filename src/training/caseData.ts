/**
 * OLL and PLL case definitions: number/name, group, and algorithms.
 *
 * Algorithms are widely published community algorithms written from
 * knowledge, not generated. The first algorithm of each case is the main one;
 * the case's state (and its diagram) is defined as the state that main
 * algorithm solves. tests/unit/cases.test.ts checks, with this project's cube
 * engine and with cubing.js, that:
 *   - every algorithm keeps F2L intact and solves its case (OLL: orients the
 *     last layer; PLL: solves the cube, allowing a final U adjustment),
 *   - all 57 OLL / 21 PLL cases are distinct and together cover every case,
 *   - each case's number/name matches an independent reference list
 *     (CubeSkills OLL/PLL PDFs), and its group matches its structure.
 */

export type CaseSet = "OLL" | "PLL";

export interface CaseGroupDef {
  id: string;
  set: CaseSet;
  name: string;
  /** Short, plain-language description of what the cases have in common. */
  hint: string;
}

export interface CaseDef {
  set: CaseSet;
  /** OLL number (1–57) or PLL name (e.g. "Jb"). */
  key: string;
  group: string;
  nickname?: string;
  /** Main algorithm first, then alternatives. */
  algs: readonly string[];
}

export const GROUPS: readonly CaseGroupDef[] = [
  { id: "pll-edges", set: "PLL", name: "Edges only", hint: "Corners are already solved; only edges move." },
  { id: "pll-corners", set: "PLL", name: "Corners only", hint: "Edges are already solved; only corners move." },
  { id: "pll-adjacent", set: "PLL", name: "Adjacent corner swap", hint: "Two neighbouring corners swap (headlights on one side)." },
  { id: "pll-g", set: "PLL", name: "G perms", hint: "Three corners and three edges cycle at the same time." },
  { id: "pll-diagonal", set: "PLL", name: "Diagonal corner swap", hint: "Two opposite corners swap; no headlights." },
  { id: "oll-ocll", set: "OLL", name: "All edges oriented", hint: "Cross already on top; only corners to orient." },
  { id: "oll-t", set: "OLL", name: "T shapes", hint: "A T of top colour." },
  { id: "oll-square", set: "OLL", name: "Squares", hint: "A 2×2 block of top colour in one corner." },
  { id: "oll-c", set: "OLL", name: "C shapes", hint: "A C of top colour." },
  { id: "oll-w", set: "OLL", name: "W shapes", hint: "A staircase (W) of top colour." },
  { id: "oll-corners", set: "OLL", name: "Corners oriented", hint: "All corners done; two edges flipped." },
  { id: "oll-p", set: "OLL", name: "P shapes", hint: "A P of top colour." },
  { id: "oll-i", set: "OLL", name: "I shapes", hint: "A line through the centre." },
  { id: "oll-fish", set: "OLL", name: "Fish shapes", hint: "A diagonal fish shape." },
  { id: "oll-knight", set: "OLL", name: "Knight move shapes", hint: "A line plus one corner, like a chess knight's move." },
  { id: "oll-awkward", set: "OLL", name: "Awkward shapes", hint: "An L of edges with an awkward corner pattern." },
  { id: "oll-l", set: "OLL", name: "L shapes", hint: "An L of edges with no corners oriented." },
  { id: "oll-lightning", set: "OLL", name: "Lightning bolts", hint: "A lightning-bolt shape." },
  { id: "oll-dot", set: "OLL", name: "No edges oriented", hint: "Only the centre is top colour among the edges (dot cases)." },
];

const pll = (key: string, group: string, algs: string[]): CaseDef => ({ set: "PLL", key, group, algs });
const oll = (n: number, group: string, algs: string[], nickname?: string): CaseDef => ({
  set: "OLL",
  key: String(n),
  group,
  algs,
  ...(nickname ? { nickname } : {}),
});

export const PLL_DEFS: readonly CaseDef[] = [
  pll("Ua", "pll-edges", ["R U' R U R U R U' R' U' R2", "M2 U M U2 M' U M2"]),
  pll("Ub", "pll-edges", ["R2 U R U R' U' R' U' R' U R'", "M2 U' M U2 M' U' M2"]),
  pll("H", "pll-edges", ["M2 U M2 U2 M2 U M2", "R2 U2 R U2 R2 U2 R2 U2 R U2 R2"]),
  pll("Z", "pll-edges", ["M' U M2 U M2 U M' U2 M2", "R' U' R U' R U R U' R' U R U R2 U' R'"]),
  pll("Aa", "pll-corners", ["x R' U R' D2 R U' R' D2 R2 x'", "R' F R' B2 R F' R' B2 R2"]),
  pll("Ab", "pll-corners", ["x R2 D2 R U R' D2 R U' R x'", "R B' R F2 R' B R F2 R2"]),
  pll("E", "pll-corners", ["x' R U' R' D R U R' D' R U R' D R U' R' D' x"]),
  pll("T", "pll-adjacent", ["R U R' U' R' F R2 U' R' U' R U R' F'"]),
  pll("F", "pll-adjacent", ["R' U' F' R U R' U' R' F R2 U' R' U' R U R' U R"]),
  pll("Ja", "pll-adjacent", ["x R2 F R F' R U2 r' U r U2 x'", "R' U L' U2 R U' R' U2 R L"]),
  pll("Jb", "pll-adjacent", ["R U R' F' R U R' U' R' F R2 U' R'", "R U2 R' U' R U2 L' U R' U' L"]),
  pll("Ra", "pll-adjacent", ["R U' R' U' R U R D R' U' R D' R' U2 R'"]),
  pll("Rb", "pll-adjacent", ["R2 F R U R U' R' F' R U2 R' U2 R"]),
  pll("Ga", "pll-g", ["R2 U R' U R' U' R U' R2 U' D R' U R D'"]),
  pll("Gb", "pll-g", ["R' U' R U D' R2 U R' U R U' R U' R2 D"]),
  pll("Gc", "pll-g", ["R2 U' R U' R U R' U R2 U D' R U' R' D"]),
  pll("Gd", "pll-g", ["R U R' U' D R2 U' R U' R' U R' U R2 D'"]),
  pll("V", "pll-diagonal", ["R' U R' U' y R' F' R2 U' R' U R' F R F"]),
  pll("Y", "pll-diagonal", ["F R U' R' U' R U R' F' R U R' U' R' F R F'"]),
  pll("Na", "pll-diagonal", ["R U R' U R U R' F' R U R' U' R' F R2 U' R' U2 R U' R'"]),
  pll("Nb", "pll-diagonal", ["R' U R U' R' F' U' F R U R' F R' F' R U' R"]),
];

export const OLL_DEFS: readonly CaseDef[] = [
  // All edges oriented (OCLL)
  oll(21, "oll-ocll", ["R U2 R' U' R U R' U' R U' R'", "R U R' U R U' R' U R U2 R'"], "H"),
  oll(22, "oll-ocll", ["R U2 R2 U' R2 U' R2 U2 R"], "Pi"),
  oll(23, "oll-ocll", ["R2 D' R U2 R' D R U2 R"], "Headlights"),
  oll(24, "oll-ocll", ["r U R' U' r' F R F'"], "Chameleon"),
  oll(25, "oll-ocll", ["F' r U R' U' r' F R"], "Bowtie"),
  oll(26, "oll-ocll", ["R U2 R' U' R U' R'"], "Antisune"),
  oll(27, "oll-ocll", ["R U R' U R U2 R'"], "Sune"),
  // T shapes
  oll(33, "oll-t", ["R U R' U' R' F R F'"]),
  oll(45, "oll-t", ["F R U R' U' F'"]),
  // Squares
  oll(5, "oll-square", ["r' U2 R U R' U r"]),
  oll(6, "oll-square", ["r U2 R' U' R U' r'"]),
  // C shapes
  oll(34, "oll-c", ["R U R2 U' R' F R U R U' F'"]),
  oll(46, "oll-c", ["R' U' R' F R F' U R"]),
  // W shapes
  oll(36, "oll-w", ["L' U' L U' L' U L U L F' L' F"]),
  oll(38, "oll-w", ["R U R' U R U' R' U' R' F R F'"]),
  // Corners oriented, edges flipped
  oll(28, "oll-corners", ["r U R' U' r' R U R U' R'"]),
  oll(57, "oll-corners", ["R U R' U' M' U R U' r'"]),
  // P shapes
  oll(31, "oll-p", ["R' U' F U R U' R' F' R"]),
  oll(32, "oll-p", ["L U F' U' L' U L F L'"]),
  oll(43, "oll-p", ["F' U' L' U L F"]),
  oll(44, "oll-p", ["F U R U' R' F'"]),
  // I shapes
  oll(51, "oll-i", ["F U R U' R' U R U' R' F'"]),
  oll(52, "oll-i", ["R U R' U R U' B U' B' R'"]),
  oll(55, "oll-i", ["R' F R U R U' R2 F' R2 U' R' U R U R'"]),
  oll(56, "oll-i", ["r' U' r U' R' U R U' R' U R r' U r"]),
  // Fish shapes
  oll(9, "oll-fish", ["R U R' U' R' F R2 U R' U' F'"]),
  oll(10, "oll-fish", ["R U R' U R' F R F' R U2 R'"]),
  oll(35, "oll-fish", ["R U2 R2 F R F' R U2 R'"]),
  oll(37, "oll-fish", ["F R' F' R U R U' R'"]),
  // Knight move shapes
  oll(13, "oll-knight", ["F U R U' R2 F' R U R U' R'"]),
  oll(14, "oll-knight", ["R' F R U R' F' R F U' F'"]),
  oll(15, "oll-knight", ["r' U' r R' U' R U r' U r"]),
  oll(16, "oll-knight", ["r U r' R U R' U' r U' r'"]),
  // Awkward shapes
  oll(29, "oll-awkward", ["R U R' U' R U' R' F' U' F R U R'"]),
  oll(30, "oll-awkward", ["F R' F R2 U' R' U' R U R' F2"]),
  oll(41, "oll-awkward", ["R U R' U R U2 R' F R U R' U' F'"]),
  oll(42, "oll-awkward", ["R' U' R U' R' U2 R F R U R' U' F'"]),
  // L shapes
  oll(47, "oll-l", ["R' U' R' F R F' R' F R F' U R"]),
  oll(48, "oll-l", ["F R U R' U' R U R' U' F'"]),
  oll(49, "oll-l", ["r U' r2 U r2 U r2 U' r"]),
  oll(50, "oll-l", ["r' U r2 U' r2 U' r2 U r'"]),
  oll(53, "oll-l", ["r' U' R U' R' U R U' R' U2 r"]),
  oll(54, "oll-l", ["r U R' U R U' R' U R U2 r'"]),
  // Lightning bolts
  oll(7, "oll-lightning", ["r U R' U R U2 r'"]),
  oll(8, "oll-lightning", ["l' U' L U' L' U2 l", "r' U' R U' R' U2 r"]),
  oll(11, "oll-lightning", ["r U R' U R' F R F' R U2 r'"]),
  oll(12, "oll-lightning", ["M' R' U' R U' R' U2 R U' M"]),
  oll(39, "oll-lightning", ["L F' L' U' L U F U' L'"]),
  oll(40, "oll-lightning", ["R' F R U R' U' F' U R"]),
  // No edges oriented (dot cases)
  oll(1, "oll-dot", ["R U2 R2 F R F' U2 R' F R F'"]),
  oll(2, "oll-dot", ["F R U R' U' F' f R U R' U' f'"]),
  oll(3, "oll-dot", ["f R U R' U' f' U' F R U R' U' F'"]),
  oll(4, "oll-dot", ["f R U R' U' f' U F R U R' U' F'"]),
  oll(17, "oll-dot", ["R U R' U R' F R F' U2 R' F R F'"]),
  oll(18, "oll-dot", ["r U R' U R U2 r2 U' R U' R' U2 r"]),
  oll(19, "oll-dot", ["M U R U R' U' M' R' F R F'"]),
  oll(20, "oll-dot", ["r U R' U' M2 U R U' R' U' M'"]),
];
