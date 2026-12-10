import { beforeAll, describe, expect, it } from "vitest";
import { cube3x3x3 } from "cubing/puzzles";
import type { KPattern, KPuzzle } from "cubing/kpuzzle";
import { applyAlg, faceGrid, formatMoves, invertAlg, isIdentity, parseAlg, solvedCube, type CubeState } from "../../src/cube/cube";
import * as F from "../../src/cube/facelets";
import { GROUPS } from "../../src/training/caseData";
import { ALL_CASES, OLL_CASES, PLL_CASES, readLastLayer, stateIsCase, type TrainingCase } from "../../src/training/cases";
import { REF_OLL, REF_PLL } from "./fixtures/reference-algs";

let kpuzzle: KPuzzle;
beforeAll(async () => {
  kpuzzle = await cube3x3x3.kpuzzle();
});

/* ---- Map this project's facelet state onto cubing.js slot order ---- */
type V = [number, number, number];
const EDGE_SLOTS: V[] = [
  [0, 1, 1], [1, 1, 0], [0, 1, -1], [-1, 1, 0], // UF UR UB UL
  [0, -1, 1], [1, -1, 0], [0, -1, -1], [-1, -1, 0], // DF DR DB DL
  [1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1], // FR FL BR BL
];
const CORNER_SLOTS: V[] = [
  [1, 1, 1], [1, 1, -1], [-1, 1, -1], [-1, 1, 1], // UFR URB UBL ULF
  [1, -1, 1], [-1, -1, 1], [-1, -1, -1], [1, -1, -1], // DRF DFL DLB DBR
];
const CENTER_SLOTS: V[] = [[0, 1, 0], [-1, 0, 0], [0, 0, 1], [1, 0, 0], [0, 0, -1], [0, -1, 0]]; // U L F R B D

function colorsAt(state: CubeState, pos: V): string {
  return state.stickers
    .filter((s) => s.pos[0] === pos[0] && s.pos[1] === pos[1] && s.pos[2] === pos[2])
    .map((s) => s.color)
    .sort()
    .join("");
}
function pieces(state: CubeState, slots: V[]): number[] {
  const solved = solvedCube();
  const homes = slots.map((p) => colorsAt(solved, p));
  return slots.map((p) => homes.indexOf(colorsAt(state, p)));
}

/* Deterministic PRNG so failures are reproducible. */
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("facelet engine agrees with cubing.js", () => {
  it("matches piece permutations for random sequences of every supported move type", () => {
    const rand = mulberry32(20261209);
    const bases = ["U", "D", "R", "L", "F", "B", "M", "E", "S", "r", "l", "u", "d", "f", "b", "x", "y", "z"];
    const suffix = ["", "'", "2"];
    for (let trial = 0; trial < 200; trial++) {
      const len = 1 + Math.floor(rand() * 25);
      const alg = Array.from({ length: len }, () => bases[Math.floor(rand() * bases.length)]! + suffix[Math.floor(rand() * 3)]!).join(" ");
      const ours = applyAlg(solvedCube(), alg);
      const theirs = kpuzzle.defaultPattern().applyAlg(alg).patternData;
      expect(pieces(ours, EDGE_SLOTS), alg).toEqual(theirs["EDGES"]!.pieces);
      expect(pieces(ours, CORNER_SLOTS), alg).toEqual(theirs["CORNERS"]!.pieces);
      expect(pieces(ours, CENTER_SLOTS), alg).toEqual(theirs["CENTERS"]!.pieces);
      // Identity agreement: alg followed by its inverse is the identity in both.
      const inv = invertAlg(alg);
      expect(isIdentity(applyAlg(ours, inv))).toBe(true);
      expect(kpuzzle.defaultPattern().applyAlg(alg).applyAlg(inv).isIdentical(kpuzzle.defaultPattern())).toBe(true);
    }
  });

  it("parses notation variants and rejects unknown tokens", () => {
    expect(parseAlg("R2' U2'")).toEqual([{ base: "R", amount: 2 }, { base: "U", amount: 2 }]);
    expect(parseAlg("Rw2' (U R)")).toEqual([
      { base: "r", amount: 2 },
      { base: "U", amount: 1 },
      { base: "R", amount: 1 },
    ]);
    expect(() => parseAlg("R Q")).toThrow(/Unsupported/);
    expect(invertAlg("R U2 M' x")).toBe("x' M U2 R'");
  });
});

describe("fast facelet engine agrees with the sticker model", () => {
  it("gives the same facelet colours for random sequences of every move type", () => {
    const rand = mulberry32(7);
    const bases = ["U", "D", "R", "L", "F", "B", "M", "E", "S", "r", "l", "u", "d", "f", "b", "x", "y", "z"];
    for (let trial = 0; trial < 150; trial++) {
      const alg = Array.from({ length: 1 + Math.floor(rand() * 20) }, () => bases[Math.floor(rand() * 18)]! + ["", "'", "2"][Math.floor(rand() * 3)]!).join(" ");
      const sticker = applyAlg(solvedCube(), alg);
      const expected = (["U", "R", "F", "D", "L", "B"] as const).map((f) => faceGrid(sticker, f).flat().join("")).join("");
      expect(F.toFaceletString(F.fromAlg(alg)), alg).toBe(expected);
    }
  });
});

/* ---- cubing.js-side checks (independent of this project's engines) ---- */
const AUF = ["", "U", "U2", "U'"];
/** Whole-cube rotations, so a check can ignore which way the cube ends up held. */
const ROTATIONS = ["", "y", "y2", "y'"].flatMap((y) => ["", "x", "x2", "x'", "z", "z'"].map((r) => `${r} ${y}`.trim()));
function kpF2lIntactOriented(p: KPattern, requireOriented: boolean) {
  return ROTATIONS.some((r) => kpF2lIntactOrientedExact(r ? p.applyAlg(r) : p, requireOriented));
}
function kpF2lIntactOrientedExact(p: KPattern, requireOriented: boolean) {
  const d = p.patternData;
  if (!d["CENTERS"]!.pieces.every((x, i) => x === i)) return false;
  const E = d["EDGES"]!, C = d["CORNERS"]!;
  const f2l = E.pieces.slice(4).every((x, i) => x === i + 4) && C.pieces.slice(4).every((x, i) => x === i + 4);
  const lowerOriented = E.orientation.slice(4).every((o) => o === 0) && C.orientation.slice(4).every((o) => o === 0);
  const llOriented = E.orientation.slice(0, 4).every((o) => o === 0) && C.orientation.slice(0, 4).every((o) => o === 0);
  return f2l && lowerOriented && (!requireOriented || llOriented);
}
const kpSolved = (p: KPattern) => p.experimentalIsSolved({ ignorePuzzleOrientation: true, ignoreCenterOrientation: true });

/** Does `alg` solve case c (pre-AUF and, for PLL, post-AUF allowed) — judged by cubing.js? */
function kpSolvesCase(c: TrainingCase, start: string, rawAlg: string): boolean {
  const alg = formatMoves(parseAlg(rawAlg)); // cubing.js needs spaces between bracket groups; same moves
  const base = kpuzzle.defaultPattern().applyAlg(start);
  return AUF.some((pre) => {
    const after = base.applyAlg(`${pre} ${alg}`.trim() || "U4");
    if (c.set === "OLL") return kpF2lIntactOriented(after, true);
    return AUF.some((post) => kpSolved(post ? after.applyAlg(post) : after));
  });
}

const st = (alg: string) => F.normalizeRotation(F.fromAlg(invertAlg(alg)));

describe.each(ALL_CASES.map((c) => [c.name, c] as const))("%s", (_n, c) => {
  it("its state keeps F2L intact and is really this kind of case", () => {
    expect(F.f2lSolved(c.state)).toBe(true);
    expect(F.llOriented(c.state)).toBe(c.set === "PLL");
    expect(stateIsCase(c.state, c)).toBe(true);
    const read = readLastLayer(c.state);
    expect(read.kind).toBe(c.set === "PLL" ? "pll" : "oll");
    expect("case" in read && read.case.id).toBe(c.id);
  });

  it("every listed algorithm solves it (own engine)", () => {
    for (const alg of c.algs) {
      const ok = AUF.some((pre) => {
        const end = F.normalizeRotation(F.apply(c.state, `${pre} ${alg}`));
        if (!end || !F.f2lSolved(end)) return false;
        return c.set === "OLL" ? F.llOriented(end) : AUF.some((post) => F.isIdentity(F.apply(end, post)));
      });
      expect(ok, alg).toBe(true);
    }
  });

  it("every listed algorithm solves it (cubing.js)", () => {
    const setupMoves = invertAlg(c.algs[0]!);
    expect(kpF2lIntactOriented(kpuzzle.defaultPattern().applyAlg(setupMoves), c.set === "PLL")).toBe(true);
    for (const alg of c.algs) expect(kpSolvesCase(c, setupMoves, alg), alg).toBe(true);
  });

  it("matches the independent reference list: same case for the reference algorithm (both engines)", () => {
    const ref = c.set === "OLL" ? REF_OLL[Number(c.key)]! : REF_PLL[c.key]!;
    const refState = st(ref.alg);
    expect(refState).not.toBeNull();
    expect(c.set === "OLL" ? F.ollKey(refState!) : F.pllKey(refState!)).toBe(c.classKey);
    expect(kpSolvesCase(c, invertAlg(c.algs[0]!), ref.alg)).toBe(true);
  });

  it("probability (from the case's symmetry) matches the reference list", () => {
    const ref = c.set === "OLL" ? REF_OLL[Number(c.key)]! : REF_PLL[c.key]!;
    expect(c.probabilityLabel).toBe(ref.probability);
  });
});

describe("case library", () => {
  it("has all 57 OLL and 21 PLL cases with unique ids", () => {
    expect(OLL_CASES).toHaveLength(57);
    expect(PLL_CASES).toHaveLength(21);
    expect(new Set(OLL_CASES.map((c) => c.key))).toEqual(new Set(Array.from({ length: 57 }, (_, i) => String(i + 1))));
    expect(PLL_CASES.map((c) => c.key).sort()).toEqual(["Aa", "Ab", "E", "F", "Ga", "Gb", "Gc", "Gd", "H", "Ja", "Jb", "Na", "Nb", "Ra", "Rb", "T", "Ua", "Ub", "V", "Y", "Z"]);
    expect(new Set(ALL_CASES.map((c) => c.id)).size).toBe(78);
  });

  it("cases are pairwise distinct and cover every possible last-layer state", () => {
    expect(new Set(OLL_CASES.map((c) => c.classKey)).size).toBe(57);
    expect(new Set(PLL_CASES.map((c) => c.classKey)).size).toBe(21);
    // 216 orientation states (27 corner × 8 edge) minus the solved one; 288 permutations minus 4 solved-by-AUF.
    expect(OLL_CASES.reduce((s, c) => s + F.ollOrbitSize(c.state), 0)).toBe(215);
    expect(PLL_CASES.reduce((s, c) => s + F.pllOrbitSize(c.state), 0)).toBe(284);
  });

  it("every case is in the same group as in the reference list", () => {
    const refGroup: Record<string, string> = {
      "All Edges Oriented Correctly": "oll-ocll", "T-Shapes": "oll-t", Squares: "oll-square", "C-Shapes": "oll-c", "W-Shapes": "oll-w",
      "Corners Correct, Edges Flipped": "oll-corners", "P-Shapes": "oll-p", "I-Shapes": "oll-i", "Fish Shapes": "oll-fish",
      "Knight Move Shapes": "oll-knight", "Awkward Shapes": "oll-awkward", "L-Shapes": "oll-l", "Lightning Bolts": "oll-lightning",
      "No Edges Flipped Correctly": "oll-dot", "Permutations of Edges Only": "pll-edges", "Permutations of Corners Only": "pll-corners",
      "G Permutations (Double cycles)": "pll-g", "Swap One Set of Adjacent Corners": "pll-adjacent", "Swap One Set of Diagonal Corners": "pll-diagonal",
    };
    for (const c of ALL_CASES) {
      const ref = c.set === "OLL" ? REF_OLL[Number(c.key)]! : REF_PLL[c.key]!;
      expect(c.group, c.name).toBe(refGroup[ref.group]);
    }
    expect(new Set(ALL_CASES.map((c) => c.group))).toEqual(new Set(GROUPS.map((g) => g.id)));
  });

  it("OLL groups match their structure (oriented edges / corners on top)", () => {
    for (const c of OLL_CASES) {
      const up = (i: number) => F.colorAt(c.state, i) === "U";
      const edges = [1, 3, 5, 7].filter(up).length;
      const corners = [0, 2, 6, 8].filter(up).length;
      const expectEdges = c.group === "oll-dot" ? 0 : c.group === "oll-ocll" ? 4 : 2;
      expect(edges, c.name).toBe(expectEdges);
      if (c.group === "oll-corners") expect(corners, c.name).toBe(4);
      if (c.group === "oll-ocll") expect(corners, c.name).toBeLessThan(4);
      if (c.group === "oll-i") expect((up(1) && up(7)) || (up(3) && up(5)), c.name).toBe(true); // a line through the centre
    }
  });

  it("PLL groups match their structure (which pieces move, which corners swap)", () => {
    const ADJ = new Set(["UBL|UBR", "UBR|UFR", "UFL|UFR", "UBL|UFL"]);
    for (const c of PLL_CASES) {
      const variants = [0, 1, 2, 3].map((k) => F.cyclesOf(F.llPermutation(F.compose(F.fromAlg(["", "U", "U2", "U'"][k]!), c.state))));
      const corners = (cy: F.Slot[][]) => cy.filter((x) => x[0]!.length === 3);
      const edges = (cy: F.Slot[][]) => cy.filter((x) => x[0]!.length === 2);
      const has = (pred: (cy: F.Slot[][]) => boolean) => variants.some(pred);
      const cornerSwap = (cy: F.Slot[][], kind: "adj" | "diag") => {
        const cc = corners(cy);
        return cc.length === 1 && cc[0]!.length === 2 && ADJ.has([...cc[0]!].sort().join("|")) === (kind === "adj");
      };
      const expected = {
        "pll-edges": has((cy) => corners(cy).length === 0),
        "pll-corners": has((cy) => edges(cy).length === 0),
        "pll-g": has((cy) => corners(cy).length === 1 && corners(cy)[0]!.length === 3 && edges(cy).length === 1 && edges(cy)[0]!.length === 3),
        "pll-adjacent": has((cy) => cornerSwap(cy, "adj") && edges(cy).length === 1 && edges(cy)[0]!.length === 2),
        "pll-diagonal": has((cy) => cornerSwap(cy, "diag")),
      } as Record<string, boolean>;
      expect(expected[c.group], c.name).toBe(true);
    }
  });

  it("mirror/inverse pairs are told apart (e.g. Ua vs Ub, Ja vs Jb, OLL 26 vs 27)", () => {
    const pairs: [string, string][] = [["PLL-Ua", "PLL-Ub"], ["PLL-Ja", "PLL-Jb"], ["PLL-Aa", "PLL-Ab"], ["PLL-Ra", "PLL-Rb"], ["PLL-Na", "PLL-Nb"], ["OLL-26", "OLL-27"], ["OLL-5", "OLL-6"], ["OLL-7", "OLL-8"]];
    for (const [a, b] of pairs) {
      const ca = ALL_CASES.find((c) => c.id === a)!;
      const cb = ALL_CASES.find((c) => c.id === b)!;
      expect(ca.classKey).not.toBe(cb.classKey);
      expect(stateIsCase(ca.state, cb)).toBe(false);
    }
  });

  it("well-known algorithms land on their well-known cases", () => {
    const read = (alg: string) => {
      const r = readLastLayer(st(alg)!);
      return "case" in r ? r.case.id : r.kind;
    };
    expect(read("R U R' U R U2 R'")).toBe("OLL-27"); // Sune
    expect(read("R U2 R' U' R U' R'")).toBe("OLL-26"); // Antisune
    expect(read("F R U R' U' F'")).toBe("OLL-45");
    expect(read("R U R' U' R' F R2 U' R' U' R U R' F'")).toBe("PLL-T");
    expect(read("M2 U M2 U2 M2 U M2")).toBe("PLL-H");
    expect(read("")).toBe("solved");
    expect(read("R U R'")).toBe("f2l-broken");
  });
});
