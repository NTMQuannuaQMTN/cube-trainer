/**
 * Many generated CFOP solves, labelled by construction (see
 * fixtures/labelled-solves.ts): any of the 24 ways to hold the cube, a
 * random cross, four inserts into four different slots with y rotations
 * mixed in, a random OLL algorithm from the library (any of its algorithms,
 * any pre-adjustment) and a random PLL algorithm, which brings in wide turns,
 * slices and x/y/z rotations. Each step must be found on the exact turn its
 * line ends (its last turn: a closing rotation, as in x … x', changes nothing), and the OLL and PLL must be read as the cases those algorithms
 * solve.
 */
import { describe, expect, it } from "vitest";
import type { Face } from "../../src/cube/cube";
import { FACE_ORDER, fromAlg, normalizeRotation, ROTATIONS } from "../../src/cube/facelets";
import { parseSolution, slotsSolved, traceSolve, MILESTONES } from "../../src/review/solveState";
import { SCRAMBLE_COLORS } from "../../src/review/scramble";
import { OLL_CASES, PLL_CASES } from "../../src/training/cases";
import { startState } from "./fixtures/labelled-solves";

function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

const INSERTS = ["U R U' R'", "U' L' U L", "U R' U' R", "U' L U L'", "R U R'", "L' U' L", "R' U' R", "L U L'", "U' R U2 R' U R U' R'", "U L' U2 L U' L' U L", "R U2 R' U' R U R'", "y U R U' R'", "y' U' L' U L", "d R' U' R", "U2 F' U F", "U2 F U F'"];
const AUF = ["", "U ", "U' ", "U2 "];

interface Generated {
  text: string;
  expected: Record<string, number>;
  cross: string;
  oll: string;
  pll: string;
}

function generate(seed: number): Generated {
  const r = rng(seed);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)]!;
  const lines: [string, string][] = [];
  const inspection = pick(ROTATIONS);
  if (inspection) lines.push([inspection, "inspection"]);
  // The cross goes on whatever is at the bottom once the cube is held (later y/d rotations keep it there).
  const crossFace = FACE_ORDER[Math.floor(fromAlg(inspection)[31]! / 9)]!;
  // Cross: 4–6 outer turns, ending with a turn of the bottom layer (it moves every cross edge).
  const cross: string[] = [];
  for (let i = 0, n = 4 + Math.floor(r() * 3); i < n; i++) cross.push(pick(["R", "L", "F", "B", "U"]) + pick(["", "'", "2"]));
  cross.push("D" + pick(["", "'", "2"]));
  lines.push([cross.join(" "), "cross"]);
  // Four inserts into four different physical slots.
  const used = new Set<number>();
  let rotations = inspection;
  for (const label of ["pair1", "pair2", "pair3", "f2l"]) {
    const options = INSERTS.filter((ins) => {
      const slot = slotOf(crossFace, rotations, ins);
      return slot >= 0 && !used.has(slot);
    });
    const ins = pick(options);
    used.add(slotOf(crossFace, rotations, ins));
    lines.push([ins, label]);
    rotations += " " + ins.split(" ").filter((t) => /^[xyz]|^d/.test(t)).join(" ");
  }
  const oll = pick(OLL_CASES);
  lines.push([pick(AUF) + pick(oll.algs), "oll"]);
  const pll = pick(PLL_CASES);
  lines.push([pick(AUF) + pick(pll.algs) + " " + pick(AUF), "end"]);

  const expected: Record<string, number> = {};
  let count = 0;
  for (const [moves, label] of lines) {
    const p = parseSolution(moves);
    if (!p.ok) throw new Error(p.message);
    // A step ends on its last real turn: a rotation after it (e.g. the x' closing an A perm) changes nothing.
    let last = p.moves.length;
    while (last > 0 && p.moves[last - 1]!.rotation) last--;
    if (label !== "inspection") expected[label] = count + last;
    count += p.moves.length;
  }
  return { text: lines.map(([m, l]) => `${m} // ${l}`).join("\n"), expected, cross: SCRAMBLE_COLORS[crossFace], oll: oll.id, pll: pll.id };
}

/** The one physical slot (around the cross face, centres home) an insert disturbs, or -1. */
function slotOf(crossFace: Face, rotations: string, ins: string): number {
  const s = normalizeRotation(fromAlg(`${rotations} ${ins}`))!;
  const hit = slotsSolved(s, crossFace).map((ok, i) => (ok ? -1 : i)).filter((i) => i >= 0);
  return hit.length === 1 ? hit[0]! : -1;
}

const N = 400;

describe(`${N} generated labelled solves`, () => {
  it("finds every step on the exact turn and reads every OLL and PLL", () => {
    let boundaries = 0;
    let exact = 0;
    let cases = 0;
    let casesRight = 0;
    let crossRight = 0;
    const misses: string[] = [];
    for (let seed = 1; seed <= N; seed++) {
      const g = generate(seed);
      const p = parseSolution(g.text);
      if (!p.ok) throw new Error(p.message);
      const res = traceSolve(startState(g.text), p.moves);
      if (!res.ok) throw new Error(res.message);
      const t = res.trace;
      expect(t.solvedAtEnd, g.text).toBe(true);
      for (const id of MILESTONES) {
        if (g.expected[id] === undefined) continue;
        boundaries++;
        if (t.reached[id] === g.expected[id]) exact++;
        else misses.push(`seed ${seed} ${id}: got ${t.reached[id]}, labelled ${g.expected[id]}\n${g.text}`);
      }
      cases += 2;
      if (t.oll.kind === "case" && t.oll.id === g.oll) casesRight++;
      else misses.push(`seed ${seed} OLL: got ${JSON.stringify(t.oll)}, expected ${g.oll}`);
      if (t.pll.kind === "case" && t.pll.id === g.pll) casesRight++;
      else misses.push(`seed ${seed} PLL: got ${JSON.stringify(t.pll)}, expected ${g.pll}`);
      if (t.crossColor === g.cross) crossRight++;
    }
    console.log(`generated solves: ${exact}/${boundaries} boundaries on the exact turn, ${casesRight}/${cases} cases, ${crossRight}/${N} cross colours`);
    expect(misses.slice(0, 3)).toEqual([]);
    expect(exact).toBe(boundaries);
    expect(casesRight).toBe(cases);
    expect(crossRight).toBe(N);
  });
});
