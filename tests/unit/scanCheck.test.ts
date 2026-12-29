/**
 * Checking a reading against the cube: flags carry the move's index and a
 * plain reason; fixes are proposals (before/after shown) that change nothing
 * until applied, and applying one makes the steps and times be worked out again.
 */
import { describe, expect, it } from "vitest";
import { applyProposal, checkReading } from "../../src/review/scanCheck";
import { readText } from "../../src/review/scanText";
import { readSolution } from "../../src/review/solveState";
import { timedText } from "../scan/fixtures";
import { LABELLED_SOLVES, startState } from "./fixtures/labelled-solves";

const solve1 = LABELLED_SOLVES[0]!;
const start1 = startState(solve1.text);

/** Does applying this proposal alone leave the solve solved? */
let current: { text: string; reading: ReturnType<typeof readText> } | null = null;
function solved(p: Parameters<typeof applyProposal>[2]): boolean {
  if (!current) return false;
  const r = readSolution(start1, applyProposal(current.text, current.reading, p));
  return r.kind === "traced" && r.trace.solvedAtEnd;
}

/** Flip the n-th (0-based) timed U' in a timed list to U, keeping its time. */
function flipNthUPrime(text: string, n: number): { text: string; index: number } {
  const toks = text.replace(/\n/g, " \n ").split(" ");
  let seen = 0;
  let moveIdx = -1;
  for (let i = 0; i < toks.length; i++) {
    if (toks[i] === "\n" || toks[i] === "") continue;
    moveIdx++;
    if (toks[i]!.startsWith("U'@") && seen++ === n) {
      toks[i] = toks[i]!.replace("U'@", "U@");
      return { text: toks.join(" ").replace(/ \n /g, "\n"), index: moveIdx };
    }
  }
  throw new Error("not found");
}

describe("checking a scramble", () => {
  it("flags the same face twice in a row, both moves, by index, and only proposes fixes", () => {
    const r = readText("R U U2 F", "scramble");
    const c = checkReading(r);
    expect([...c.flagged].sort()).toEqual([1, 2]);
    expect(c.flags.find((f) => f.index === 2)!.reason).toMatch(/^Move 2 \(U\) and move 3 \(U2\) both turn U/);
    expect(c.proposals.map((p) => [p.text, p.before, p.after])).toEqual([
      ["Remove move 3 (U2): it was read twice", "R U U2 F", "R U F"],
      ["Make moves 2 and 3 one turn (U')", "R U U2 F", "R [U'] F"],
    ]);
    expect(c.undecided).toBe(0); // both reads are clear; the check flag is what asks for a decision
  });

  it("an empty scramble is a problem, not an empty success", () => {
    const c = checkReading(readText("", "scramble"));
    expect(c.problems[0]!.text).toMatch(/No moves were read/);
  });

  it("a clean scramble has nothing to say", () => {
    const c = checkReading(readText("D2 B2 U' R2 U L2 B2 D' R2 U2 F' L' F2 R B U2 L B2 D R'", "scramble"));
    expect(c).toMatchObject({ flags: [], problems: [], proposals: [], undecided: 0 });
  });
});

describe("checking moves against the cube", () => {
  it("the labelled solve, as written, solves the cube with nothing flagged", () => {
    const c = checkReading(readText(solve1.text, "moves"), start1);
    expect(c).toMatchObject({ flags: [], problems: [], proposals: [] });
  });

  it("moves after the cube is solved are flagged with their index", () => {
    const text = `${solve1.text}\nR U`;
    const r = readText(text, "moves");
    const c = checkReading(r, start1);
    const n = r.tokens.length;
    expect([...c.flagged].sort((a, b) => a - b)).toEqual([n - 2, n - 1]);
    expect(c.flags.find((f) => f.index === n - 2)!.reason).toBe(`The cube was already solved after move ${n - 2}, so move ${n - 1} (R) comes after the solve.`);
    expect(c.proposals[0]!.text).toBe(`Remove moves ${n - 1}–${n} (after the cube was solved)`);
  });

  it("a wrong turn direction: flagged, a fix proposed with before and after, nothing changed until it is applied", () => {
    const timed = timedText(solve1.text);
    const { text, index } = flipNthUPrime(timed, 1);
    const r = readText(text, "moves");
    const c = checkReading(r, start1);
    expect(c.flags.find((f) => f.index === index)!.reason).toContain(`After these moves the cube isn't solved; with move ${index + 1} (${r.tokens[index]!.raw}) as U' instead, it is. It may be misread.`);
    const fix = c.proposals.find((p) => p.edits.length === 1 && p.edits[0]!.kind === "change" && p.edits[0]!.index === index);
    expect(fix, JSON.stringify(c.proposals.map((p) => p.text))).toBeDefined();
    expect(fix!.text).toBe(`move ${index + 1}: U → U'`);
    expect(fix!.before).not.toBe(fix!.after);

    // Before the fix the typed text is untouched, and the steps can't all be found.
    const before = readSolution(start1, text);
    expect(before.kind === "traced" && before.trace.solvedAtEnd).toBe(false);

    // Applying it: the turn changes in place, its time is kept, and the steps and times are worked out again.
    const fixed = applyProposal(text, r, fix!);
    expect(fixed).toBe(timed);
    const after = readSolution(start1, fixed);
    const clean = readSolution(start1, timed);
    expect(after.kind).toBe("traced");
    if (after.kind !== "traced" || clean.kind !== "traced") return;
    expect(after.trace.solvedAtEnd).toBe(true);
    expect(after.marks.markers).toEqual(clean.marks.markers);
    expect(after.marks.markers.end).toBeTypeOf("number");
  });

  it("two wrong turns: no single fix is pretended; the problem is stated", () => {
    const once = flipNthUPrime(timedText(solve1.text), 1).text;
    const text = once.replace("R2@", "R@");
    const r = readText(text, "moves");
    current = { text, reading: r };
    const c = checkReading(r, start1);
    // Either a two-turn change is offered as such (both turns named), or the problem is stated; never a one-turn "fix".
    const twoTurn = c.flags.filter((f) => /changing move \d+ .* and move \d+ .* solves it/.test(f.reason));
    expect(twoTurn.length > 0 || c.problems.some((p) => /no change of one or two turns/.test(p.text))).toBe(true);
    expect(c.proposals.some((p) => p.edits.length === 1 && solved(p))).toBe(false);
  });

  it("times that go backwards are flagged at the later move", () => {
    const r = readText("R@2.00 U@1.50 F@2.10", "moves");
    const c = checkReading(r);
    expect(c.flagged.has(1)).toBe(true);
    expect(c.flags.find((f) => f.index === 1)!.reason).toMatch(/earlier than/);
  });

  it("a turn undone by the next one on the same line is flagged as a check, not removed", () => {
    const r = readText("R U U' F", "moves");
    const c = checkReading(r);
    expect([...c.flagged].sort()).toEqual([1, 2]);
    expect(r.tokens.map((t) => t.move)).toEqual(["R", "U", "U'", "F"]);
  });
});
