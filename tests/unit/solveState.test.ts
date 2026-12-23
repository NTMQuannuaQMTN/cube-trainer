import { describe, expect, it } from "vitest";
import { invertAlg } from "../../src/cube/cube";
import { fromAlg, normalizeRotation } from "../../src/cube/facelets";
import { checkScramble } from "../../src/review/scramble";
import { computeBreakdown, validateAll } from "../../src/review/markers";
import {
  findRepairs,
  firstReached,
  marksFromTrace,
  moveFractions,
  parseSolution,
  traceSolve,
  type SolveMove,
  type SolveTrace,
} from "../../src/review/solveState";
import { parseAlg } from "../../src/cube/cube";
import { LABELLED_SOLVES, readLabels, startState } from "./fixtures/labelled-solves";

const solutionText = (text: string) => text.split("\n").map((l) => l.split("//")[0]).join(" ");
const countMoves = (line: string) => line.split(/\s+/).filter(Boolean).length;

function parsed(text: string): SolveMove[] {
  const p = parseSolution(text);
  if (!p.ok) throw new Error(p.message);
  return p.moves;
}

function trace(scramble: number[] | null, moves: SolveMove[]): SolveTrace {
  const r = traceSolve(scramble, moves);
  if (!r.ok) throw new Error(r.message);
  return r.trace;
}

/** Timestamps: 0.11 s a turn, 0.05 s a rotation, and a 0.4 s recognition pause at each new line. */
function timed(text: string): { text: string; times: number[] } {
  let t = 2;
  const times: number[] = [];
  const lines = text.split("\n").map((line) => {
    const [moves, label] = line.split("//");
    t += 0.4;
    const toks = moves!.split(/\s+/).filter(Boolean).map((tok) => {
      t += /^[xyz]/.test(tok) ? 0.05 : 0.11;
      t = Math.round(t * 1000) / 1000;
      times.push(t);
      return `${tok}@${t}`;
    });
    return `${toks.join(" ")} // ${label ?? ""}`;
  });
  return { text: lines.join("\n"), times };
}

describe("parseSolution", () => {
  it("reads common notation, comments, brackets and times", () => {
    const p = parseSolution("x2 // inspection\n(R U R') Rw2 M' u y’ R@1.5 U'@0:01.62");
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(p.moves.map((m) => m.notation)).toEqual(["x2", "R", "U", "R'", "r2", "M'", "u", "y'", "R", "U'"]);
    expect(p.moves.map((m) => m.t)).toEqual([null, null, null, null, null, null, null, null, 1.5, 1.62]);
    expect(p.moves.map((m) => m.rotation)).toEqual([true, false, false, false, false, false, false, true, false, false]);
    expect(p.timed).toBe(2);
  });

  it("explains what it can't read", () => {
    expect(parseSolution("")).toMatchObject({ ok: false });
    expect(parseSolution("R U Q")).toMatchObject({ ok: false, message: expect.stringContaining('"Q"') });
    expect(parseSolution("R@abc")).toMatchObject({ ok: false, message: expect.stringContaining("@") });
    expect(parseSolution("R@2 U@1")).toMatchObject({ ok: false, message: expect.stringContaining("backwards") });
  });
});

describe("firstReached", () => {
  it("takes the first turn reaching each level after the previous one, through brief dips", () => {
    // cross at 2, dips to 0 mid-insert, pair at 5, ...
    expect(firstReached([0, 0, 1, 0, 0, 2, 1, 3, 4, 5, 5, 6, 7])).toEqual([2, 5, 7, 8, 9, 11, 12]);
    // two pairs on one turn
    expect(firstReached([0, 1, 3, 4, 5, 6, 7])).toEqual([1, 2, 2, 3, 4, 5, 6]);
    // never solved
    expect(firstReached([0, 1, 2, 2])).toEqual([1, 2, null, null, null, null, null]);
  });
});

describe("labelled solves", () => {
  for (const solve of LABELLED_SOLVES) {
    describe(solve.name, () => {
      const { expected } = readLabels(solve.text, countMoves);
      const moves = parsed(solve.text);
      const scrambleState = startState(solve.text);

      it("finds every step on the exact turn", () => {
        const t = trace(scrambleState, moves);
        expect(t.solvedAtEnd).toBe(true);
        const got = Object.fromEntries(Object.entries(t.reached).filter(([k]) => k in expected));
        expect(got).toEqual(expected);
        expect(t.crossColor).toBe(solve.cross);
      });

      it("reads the OLL and PLL that came up", () => {
        const t = trace(scrambleState, moves);
        expect(t.oll).toEqual(solve.oll === "skip" ? { kind: "skip" } : { kind: "case", id: solve.oll });
        expect(t.pll).toEqual(solve.pll === "skip" ? { kind: "skip" } : { kind: "case", id: solve.pll });
      });

      it("gives exact marks from timed turns, which the review accepts", () => {
        const { text, times } = timed(solve.text);
        const t = trace(scrambleState, parsed(text));
        const m = marksFromTrace(t);
        for (const [id, count] of Object.entries(expected)) {
          const value = m.markers[id as keyof typeof m.markers];
          // PLL skip: OLL's mark is the solved turn (the adjustment counts in OLL).
          const want = id === "oll" && m.skips.pll ? times[expected.end! - 1] : times[count - 1];
          if (value !== undefined) expect(value).toBe(want);
        }
        expect(m.untimed).toEqual([]);
        // The review takes these marks as they are (strictly increasing, skips consistent).
        const markers = { start: 2, ...m.markers };
        expect(validateAll(markers, m.skips, null)).toEqual([]);
        expect(computeBreakdown(markers, m.skips).complete).toBe(true);
      });

      it("finds the same steps without the scramble, inferring the start from the moves", () => {
        const t = trace(null, moves);
        expect(t.start).toBe("inferred");
        expect(Object.fromEntries(Object.entries(t.reached).filter(([k]) => k in expected))).toEqual(expected);
      });
    });
  }

  it("works from the typed outer-turn scramble of a solve", () => {
    const solve = LABELLED_SOLVES[0]!;
    const c = checkScramble(solve.scramble!);
    expect(c.ok).toBe(true);
    if (!c.ok) return;
    expect(c.state).toEqual(startState(solve.text));
    const t = trace(c.state, parsed(solve.text));
    expect(t.solvedAtEnd).toBe(true);
    expect(t.crossColor).toBe("white");
    expect(Object.fromEntries(Object.entries(t.reached).filter(([k]) => k !== "pair4"))).toEqual(readLabels(solve.text, countMoves).expected);
  });

  it("works from a typed outer-turn scramble, with the cube held another way round", () => {
    // Same physical start as the first solve, but its state reached by a plain scramble:
    // normalise away the solution's whole-cube rotation, then the solve begins with x2.
    const solve = LABELLED_SOLVES[0]!;
    const start = normalizeRotation(startState(solve.text))!;
    const t = trace(start, parsed(solve.text));
    expect(t.solvedAtEnd).toBe(true);
    expect(t.reached.cross).toBe(6);
  });
});

describe("special cases", () => {
  it("leaves pair 1 out of the marks after an XCross and turns zero-length OLL/PLL into skips", () => {
    const xcross = LABELLED_SOLVES.find((s) => s.name.startsWith("XCross"))!;
    const { text } = timed(xcross.text);
    const m = marksFromTrace(trace(startState(xcross.text), parsed(text)));
    expect(m.markers.pair1).toBeUndefined();
    expect(m.markers.cross).toBeDefined();
    expect(m.notes.join(" ")).toMatch(/XCross/);

    const ollSkip = LABELLED_SOLVES.find((s) => s.oll === "skip")!;
    const m2 = marksFromTrace(trace(startState(ollSkip.text), parsed(timed(ollSkip.text).text)));
    expect(m2.skips).toEqual({ oll: true, pll: false });
    expect(m2.markers.oll).toBeUndefined();
    expect(m2.oll).toEqual({ kind: "skip" });

    const pllSkip = LABELLED_SOLVES.find((s) => s.pll === "skip")!;
    const pllTimed = timed(pllSkip.text);
    const m3 = marksFromTrace(trace(startState(pllSkip.text), parsed(pllTimed.text)));
    expect(m3.skips).toEqual({ oll: false, pll: true });
    expect(m3.markers.end).toBeUndefined();
    // The final U2 counts in OLL, so OLL complete (and with it the solve's end) is the solved turn.
    expect(m3.markers.oll).toBe(pllTimed.times[pllTimed.times.length - 1]);
    expect(m3.notes.join(" ")).toMatch(/U2/);
  });

  it("reports untimed milestones instead of guessing their times", () => {
    const solve = LABELLED_SOLVES[0]!;
    const m = marksFromTrace(trace(startState(solve.text), parsed(solve.text)));
    expect(m.markers).toEqual({});
    expect(m.untimed).toEqual(["cross", "pair1", "pair2", "pair3", "f2l", "oll", "end"]);
  });

  it("stops cleanly when the solve is cut short", () => {
    const solve = LABELLED_SOLVES[0]!;
    const all = parsed(solve.text);
    const t = trace(startState(solve.text), all.slice(0, 14));
    expect(t.solvedAtEnd).toBe(false);
    expect(t.reached).toMatchObject({ cross: 6, pair1: 10, pair2: 14, pair3: null, f2l: null, oll: null, end: null });
    expect(t.oll).toEqual({ kind: "unknown" });
    expect(t.pll).toEqual({ kind: "unknown" });
    const m = marksFromTrace(t);
    expect(m.skips).toEqual({ oll: false, pll: false });
  });

  it("has no cross face when the moves never make a cross", () => {
    const t = trace(fromAlg("R U F D L B R2 U2 F'"), parsed("R U"));
    expect(t.crossFace).toBeNull();
    expect(t.steps).toEqual([]);
  });

  it("gives turn-count fractions for steering motion suggestions", () => {
    const solve = LABELLED_SOLVES[0]!;
    const f = moveFractions(trace(startState(solve.text), parsed(solve.text)));
    // 5 cross turns out of 5+4+4+4(+y)+4+7+16 = 44 turns
    expect(f.cross).toBeCloseTo(5 / 44, 5);
    expect(f.oll).toBeCloseTo(28 / 44, 5);
  });
});

describe("typos", () => {
  const solve = LABELLED_SOLVES[1]!;
  const sol = solutionText(solve.text);
  const scramble = fromAlg(invertAlg(sol));

  it("suggests the single change that makes a mistyped solution solve the cube", () => {
    const moves = parsed(sol);
    const i = moves.findIndex((m, k) => k > 20 && m.notation === "U'");
    const typo = moves.map((m, k) => (k === i ? parsed("U")[0]! : m));
    const t = trace(scramble, typo);
    expect(t.solvedAtEnd).toBe(false);
    expect(t.repairs.map((r) => r.text)).toContain(`move ${i + 1}: U → U'`);
  });

  it("suggests the missing move when one was left out", () => {
    const moves = parsed(sol);
    const dropped = [...moves.slice(0, 3), ...moves.slice(4)];
    const r = findRepairs(scramble, dropped.map((m) => m.move));
    expect(r.map((x) => x.text)).toContain(`insert ${moves[3]!.notation} before move 4`);
  });

  it("checks a scramble typed by the user the same way", () => {
    const c = checkScramble("R U R' U'");
    expect(c.ok).toBe(true);
    if (!c.ok) return;
    const t = trace(c.state, parsed("U R U' R'"));
    expect(t.solvedAtEnd).toBe(true);
    expect(parseAlg("U R U' R'").length).toBe(4);
  });
});
