/**
 * Tier A: reading synthetic text (frozen fixtures in tests/scan/fixtures.ts).
 * No images are involved; this measures the text reader and the cube-state
 * checks only. The report is printed and written to tests/scan/.reports/.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkReading } from "../../src/review/scanCheck";
import { readText } from "../../src/review/scanText";
import { REGRESSION_CASES, TIER_A, type ScanFixture } from "../scan/fixtures";
import { report, scoreFixture, summarise, type FixtureScore } from "../scan/metrics";
import { LABELLED_SOLVES, startState } from "./fixtures/labelled-solves";

function run(f: ScanFixture): FixtureScore {
  const start = f.kind === "moves" && f.solve !== undefined ? startState(LABELLED_SOLVES[f.solve]!.text) : null;
  const reading = readText(f.input, f.kind);
  const check = checkReading(reading, start);
  return scoreFixture(
    f,
    { moves: reading.tokens.map((t) => t.move), times: reading.tokens.map((t) => t.t), flagged: [...check.flagged], problems: check.problems.length },
    start,
  );
}

const scores = TIER_A.map(run);
const regression = REGRESSION_CASES.map(run);

describe("tier A: synthetic text", () => {
  it("writes the report", () => {
    const text = [report("Tier A — synthetic text (frozen fixtures)", scores), regression.length ? report("Tier A — regression cases added after failures", regression) : "Tier A regression cases: none"].join("\n\n");
    mkdirSync(join(process.cwd(), "tests/scan/.reports"), { recursive: true });
    writeFileSync(join(process.cwd(), "tests/scan/.reports/tier-a.txt"), `${text}\n`);
    console.log(text);
  });

  it("never leaves a wrong move unflagged", () => {
    const all = [...scores, ...regression];
    expect(all.filter((s) => s.silentWrong > 0).map((s) => `${s.id}: ${s.detail}`)).toEqual([]);
    expect(all.filter((s) => s.silentSeq).map((s) => s.id)).toEqual([]);
    expect(all.filter((s) => s.timeSilent > 0).map((s) => `${s.id}: ${s.detail}`)).toEqual([]);
  });

  it("flags every input that needs a look", () => {
    expect([...scores, ...regression].filter((s) => s.mustFlagMissed).map((s) => s.id)).toEqual([]);
  });

  it("reads clean input exactly and without flags", () => {
    const clean = scores.filter((s) => s.category === "clean");
    expect(clean.filter((s) => !s.exact || s.flaggedCount > 0).map((s) => `${s.id}: ${s.detail} flagged ${s.flaggedCount}`)).toEqual([]);
  });

  it("the six labelled CFOP solves still land every step on its exact turn (and second, when timed)", () => {
    const labelled = scores.filter((s) => /^A-mov-\d-(clean|timed)$/.test(s.id));
    expect(labelled).toHaveLength(12);
    for (const s of labelled) {
      expect(s.boundaries.length, s.id).toBeGreaterThan(0);
      for (const b of s.boundaries) {
        expect(b.errMoves, `${s.id} ${b.id}`).toBe(0);
        if (s.id.endsWith("timed")) expect(b.errSec, `${s.id} ${b.id}`).toBe(0);
      }
    }
    expect(summarise(labelled).exact).toBe(12);
  });
});
