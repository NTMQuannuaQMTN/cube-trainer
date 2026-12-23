import { beforeAll, describe, expect, it } from "vitest";
import { initialize, solvePattern } from "min2phase";
import { cube3x3x3 } from "cubing/puzzles";
import type { KPuzzle } from "cubing/kpuzzle";
import { invertAlg } from "../../src/cube/cube";
import * as F from "../../src/cube/facelets";
import { ALL_CASES, getCase, stateIsCase } from "../../src/training/cases";
import { generateSetup, randomCaseState, revealsAlgorithm, simplify, verifySetup } from "../../src/training/setup";
import { parseAlg, formatMoves } from "../../src/cube/cube";

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const solve = async (f: string) => solvePattern(f);
let kpuzzle: KPuzzle;
beforeAll(async () => {
  initialize();
  kpuzzle = await cube3x3x3.kpuzzle();
});

describe("random case states", () => {
  it("always present the requested case, from varied angles", () => {
    const rng = mulberry32(1);
    for (const c of ALL_CASES) {
      const seen = new Set<string>();
      for (let i = 0; i < 12; i++) {
        const s = randomCaseState(c, rng);
        expect(stateIsCase(s, c), c.name).toBe(true);
        seen.add(s.join(","));
      }
      expect(seen.size, c.name).toBeGreaterThan(1);
    }
  });

  it("OLL states come with varied last-layer permutations", () => {
    const rng = mulberry32(2);
    const c = getCase("OLL-21")!;
    const perms = new Set(Array.from({ length: 30 }, () => JSON.stringify(F.llPermutation(randomCaseState(c, rng)))));
    expect(perms.size).toBeGreaterThan(5);
  });
});

describe("setup generator (min2phase solver, verified by both engines)", () => {
  it("the bundled solver module is present and solves a scrambled cube", () => {
    const scramble = "R U F' L2 D B' R2 U' F2 L D2 B U2";
    const sol = solvePattern(F.toFaceletString(F.fromAlg(scramble)));
    expect(F.isIdentity(F.apply(F.fromAlg(scramble), sol))).toBe(true);
  });

  it("gives every case a correct setup that is not the reverse of its algorithms", async () => {
    const rng = mulberry32(3);
    for (const c of ALL_CASES) {
      for (let i = 0; i < 3; i++) {
        const g = await generateSetup(c, solve, rng, c.algs);
        expect(verifySetup(c, g.moves), `${c.name}: ${g.moves}`).toBe(true);
        expect(revealsAlgorithm(g.moves, c.algs), `${c.name}: ${g.moves}`).toBe(false);
        // Only plain face turns, like a scramble.
        expect(parseAlg(g.moves).every((m) => "URFDLB".includes(m.base))).toBe(true);
        // cubing.js agrees: after the setup, the main algorithm leaves F2L solved
        // (and for PLL the cube solved, allowing top-layer turns).
        const after = kpuzzle.defaultPattern().applyAlg(g.moves);
        const ok = ["", "U", "U2", "U'"].some((pre) => {
          const p = after.applyAlg(`${pre} ${formatMoves(parseAlg(c.algs[0]!))}`.trim());
          if (c.set === "PLL") return ["", "U", "U2", "U'"].some((post) => (post ? p.applyAlg(post) : p).experimentalIsSolved({ ignorePuzzleOrientation: true, ignoreCenterOrientation: true }));
          const d = p.patternData;
          return d["EDGES"]!.orientation.every((o) => o === 0) && d["CORNERS"]!.orientation.every((o) => o === 0) && d["EDGES"]!.pieces.slice(4).every((x, k) => x === k + 4) && d["CORNERS"]!.pieces.slice(4).every((x, k) => x === k + 4);
        });
        expect(ok, `${c.name}: ${g.moves}`).toBe(true);
      }
    }
  }, 30_000); // 78 cases × 3 solver runs: about 5 s on a laptop, so the default 5 s limit was flaky

  /** A solver whose first n answers are treated as "algorithms the user is learning", so their reverse must not be shown. */
  const learningSolver = (n: number) => {
    const avoid: string[] = [];
    let calls = 0;
    const solver = async (f: string) => {
      const sol = solvePattern(f);
      if (calls++ < n) avoid.push(sol);
      return sol;
    };
    return { avoid, solver, calls: () => calls };
  };

  it("regenerates when the solver's answer would be the reverse of a known algorithm", async () => {
    const c = getCase("OLL-27")!;
    const { avoid, solver, calls } = learningSolver(1);
    const g = await generateSetup(c, solver, mulberry32(4), avoid);
    expect(calls()).toBe(2);
    expect(g.method).toBe("solver");
    expect(revealsAlgorithm(g.moves, avoid)).toBe(false);
    expect(verifySetup(c, g.moves)).toBe(true);
  });

  it("falls back to random opening turns + solver if plain answers keep revealing algorithms", async () => {
    const c = getCase("PLL-Ua")!;
    const { avoid, solver } = learningSolver(6);
    const g = await generateSetup(c, solver, mulberry32(5), avoid);
    expect(g.method).toBe("prefixed");
    expect(revealsAlgorithm(g.moves, avoid)).toBe(false);
    expect(verifySetup(c, g.moves)).toBe(true);
  });
});

describe("setup helpers", () => {
  it("detects a setup that is (or contains) a reversed algorithm, ignoring AUFs and spelling", () => {
    const t = "R U R' U' R' F R2 U' R' U' R U R' F'";
    expect(revealsAlgorithm(`U2 ${invertAlg(t)} U'`, [t])).toBe(true);
    expect(revealsAlgorithm(`D2 ${invertAlg(t)}`, [t])).toBe(true);
    expect(revealsAlgorithm("F2 U' F2 D R2 B2 U B2 D' R2", [t])).toBe(false);
    expect(revealsAlgorithm("R2' U", ["U' R2"])).toBe(true);
  });

  it("merges neighbouring turns of the same face", () => {
    expect(formatMoves(simplify(parseAlg("R R2 U U' F")))).toBe("R' F");
    expect(formatMoves(simplify(parseAlg("D D D D")))).toBe("");
  });

  it("verifySetup rejects setups for the wrong case or that break F2L", () => {
    const t = getCase("PLL-T")!;
    expect(verifySetup(t, invertAlg(t.algs[0]!))).toBe(true);
    expect(verifySetup(t, invertAlg(getCase("PLL-Jb")!.algs[0]!))).toBe(false);
    expect(verifySetup(t, "R U R'")).toBe(false);
  });
});
