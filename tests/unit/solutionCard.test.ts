/**
 * Server-renders the Solution card for timed, untimed, mistyped and
 * unreadable moves (no DOM needed).
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { readSolution } from "../../src/review/solveState";
import { SolutionCard } from "../../src/views/review/SolutionCard";
import { LABELLED_SOLVES, startState } from "./fixtures/labelled-solves";

const SOLVE = LABELLED_SOLVES[0]!;

function render(solution: string, scramble: number[] | null) {
  return renderToStaticMarkup(
    createElement(SolutionCard, {
      solution,
      reading: readSolution(scramble, solution),
      hasScramble: scramble !== null,
      scrambleState: scramble,
      markers: {},
      oll: { kind: "unknown" },
      pll: { kind: "unknown" },
      onSave: () => {},
      onApply: () => null,
      onSeek: () => {},
    }),
  );
}
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ");

/** The labelled solve with a time on every turn: 0.1 s apart from 3.0 s. */
function withTimes(src: string): string {
  let t = 3;
  return src
    .split("\n")
    .map((l) => {
      const [moves, label] = l.split("//");
      return moves!.split(/\s+/).filter(Boolean).map((m) => `${m}@${(t = Math.round((t + 0.1) * 10) / 10)}`).join(" ") + ` //${label}`;
    })
    .join("\n");
}

describe("SolutionCard", () => {
  it("shows each step with its turns and exact end time, the cases, and offers the marks", () => {
    const out = text(render(withTimes(SOLVE.text), startState(SOLVE.text)));
    expect(out).toContain("Cross on white");
    // The inspection rotation is part of the cross step; it isn't counted as a turn.
    expect(out).toMatch(/Cross x2 F R' D2 L D' 5 0:03\.60/);
    expect(out).toMatch(/F2L pair 4 U R U' R' 4 0:05\.30/);
    expect(out).toContain("OLL: OLL 27");
    expect(out).toContain("PLL: T perm");
    expect(out).toContain("Use these 7 marks and the cases");
    expect(out).not.toContain("isn't solved");
  });

  it("without times, gives turn positions and says no marks come from them", () => {
    const out = text(render(SOLVE.text, startState(SOLVE.text)));
    expect(out).toContain("turn 6");
    expect(out).toContain("No times on these moves");
    expect(out).toContain("Use these cases");
    expect(out).not.toContain("marks and the cases");
  });

  it("without a scramble, says the start is worked out from the moves", () => {
    expect(text(render(SOLVE.text, null))).toContain("No scramble entered");
  });

  it("points at the likely typo when the moves don't solve the scramble", () => {
    const typo = SOLVE.text.replace("U R U' R' // pair1", "U R U R' // pair1");
    const out = text(render(typo, startState(SOLVE.text)));
    expect(out).toContain("After these moves the cube isn't solved");
    expect(out).toContain("move 9: U → U'");
  });

  it("offers the fix for review only: the typed moves stay as they are until it is applied", () => {
    const typo = SOLVE.text.replace("U R U' R' // pair1", "U R U R' // pair1");
    const html = render(typo, startState(SOLVE.text));
    const out = text(html);
    expect(out).toContain("Nothing changes until you review and apply one");
    expect(out).toMatch(/Review change/);
    expect(html).toContain('data-testid="solution-flags"');
    expect(out).toMatch(/Move 9 \(U\): After these moves the cube isn't solved; with move 9 \(U\) as U' instead, it is/);
  });

  it("a look-alike typed in (1 for ') is flagged by move number, not silently read as a prime", () => {
    const typo = SOLVE.text.replace("U R U' R' // pair1", "U R U1 R' // pair1");
    const html = render(typo, startState(SOLVE.text));
    const out = text(html);
    expect(html).toContain('data-testid="solution-token-flags"');
    expect(out).toContain("Some moves need a look");
    expect(out).toMatch(/Move 9 \(U1\): .*misread ' \(prime\)/);
    expect(out).toContain("Decide them one by one");
  });

  it("keeps an unreadable draft and explains what's wrong", () => {
    const out = text(render("R U R' Qx", startState(SOLVE.text)));
    expect(out).toContain("can't be followed yet");
    expect(out).toContain('"Qx"');
    expect(out).toContain("Your text is saved as it is");
  });
});
