import { beforeAll, describe, expect, it } from "vitest";
import { cube3x3x3 } from "cubing/puzzles";
import type { KPuzzle } from "cubing/kpuzzle";
import {
  applyAlg,
  centersHome,
  f2lSolved,
  invertAlg,
  isIdentity,
  lastLayerOriented,
  lastLayerPermutation,
  parseAlg,
  permutationCycles,
  solvedCube,
  type CubeState,
} from "../../src/cube/cube";
import { PLL_CASES } from "../../src/training/pll";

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
    expect(parseAlg("Rw2' (U R)")).toEqual([
      { base: "r", amount: 2 },
      { base: "U", amount: 1 },
      { base: "R", amount: 1 },
    ]);
    expect(() => parseAlg("R Q")).toThrow(/Unsupported/);
    expect(invertAlg("R U2 M' x")).toBe("x' M U2 R'");
  });
});

describe.each(PLL_CASES.map((c) => [c.id, c] as const))("PLL case %s", (_id, c) => {
  const state = () => applyAlg(solvedCube(), c.setup.moves);

  it("setup is the inverse of the displayed algorithm", () => {
    expect(c.setup.method).toBe("inverse-of-algorithm");
    expect(c.setup.moves).toBe(invertAlg(c.algorithm.moves));
  });

  it("setup keeps F2L and centres solved and the last layer oriented", () => {
    const s = state();
    expect(centersHome(s)).toBe(true);
    expect(f2lSolved(s)).toBe(true);
    expect(lastLayerOriented(s)).toBe(true);
  });

  it("setup produces the intended PLL permutation (exact, no AUF offset)", () => {
    const cycles = permutationCycles(lastLayerPermutation(state()));
    const norm = (cs: string[][]) => cs.map((cy) => {
      const i = cy.indexOf([...cy].sort()[0]!);
      return [...cy.slice(i), ...cy.slice(0, i)].join(">");
    }).sort();
    expect(norm(cycles)).toEqual(norm(c.expectedCycles));
  });

  it("displayed algorithm solves the setup (own engine)", () => {
    expect(isIdentity(applyAlg(state(), c.algorithm.moves))).toBe(true);
  });

  it("cubing.js agrees: setup state is F2L-solved/LL-oriented and the algorithm solves it", () => {
    const p = kpuzzle.defaultPattern().applyAlg(c.setup.moves).patternData;
    const E = p["EDGES"]!, C = p["CORNERS"]!, Z = p["CENTERS"]!;
    expect(E.pieces.slice(4)).toEqual([4, 5, 6, 7, 8, 9, 10, 11]);
    expect(C.pieces.slice(4)).toEqual([4, 5, 6, 7]);
    expect(Z.pieces).toEqual([0, 1, 2, 3, 4, 5]);
    expect(E.orientation.every((o) => o === 0)).toBe(true);
    expect(C.orientation.every((o) => o === 0)).toBe(true);
    const solvedAfter = kpuzzle.defaultPattern().applyAlg(c.setup.moves).applyAlg(c.algorithm.moves);
    expect(solvedAfter.isIdentical(kpuzzle.defaultPattern())).toBe(true);
  });

  it("an independent alternative algorithm solves the same state (allowing AUF)", () => {
    for (const alt of c.crossCheckAlgorithms) {
      const ok = ["", "U ", "U' ", "U2 "].some((pre) =>
        ["", " U", " U'", " U2"].some((post) => isIdentity(applyAlg(state(), `${pre}${alt}${post}`))),
      );
      expect(ok, alt).toBe(true);
    }
  });
});

describe("case library", () => {
  it("contains exactly the six prototype cases with unique ids", () => {
    expect(PLL_CASES.map((c) => c.id)).toEqual(["T", "Jb", "Ua", "Ub", "H", "Z"]);
    expect(new Set(PLL_CASES.map((c) => c.algorithm.id)).size).toBe(6);
  });

  it("distinguishes mirror/inverse pairs: Ua and Ub states differ", () => {
    const ua = PLL_CASES.find((c) => c.id === "Ua")!;
    const ub = PLL_CASES.find((c) => c.id === "Ub")!;
    const a = applyAlg(solvedCube(), ua.setup.moves);
    expect(isIdentity(applyAlg(a, ub.algorithm.moves))).toBe(false);
    expect(isIdentity(applyAlg(a, ua.algorithm.moves))).toBe(true);
  });
});
