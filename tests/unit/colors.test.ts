import { describe, expect, it } from "vitest";
import { analyseByColor, topOf } from "../../src/coach/stats";
import { FACE_NORMALS, invertAlg, type Face } from "../../src/cube/cube";
import {
  colorMapFor,
  frontsFor,
  HOME,
  HOME_MAP,
  isValidOrientation,
  ORIENTATIONS,
  parseTops,
  randomOrientation,
  STICKER_COLORS,
  type StickerColor,
} from "../../src/cube/colors";
import { apply, colorAt, fromAlg, ROTATIONS } from "../../src/cube/facelets";
import type { Attempt, RecognitionAttempt } from "../../src/storage/model";
import { ALL_CASES } from "../../src/training/cases";

const faceOf = (c: StickerColor) => (Object.keys(HOME) as Face[]).find((f) => HOME[f] === c)!;
const cross = (a: readonly number[], b: readonly number[]) =>
  [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!].map((x) => x + 0); // + 0 turns -0 into 0
const OPPOSITE: Record<StickerColor, StickerColor> = { yellow: "white", white: "yellow", green: "blue", blue: "green", orange: "red", red: "orange" };

describe("colour-neutral orientations", () => {
  it("has the 24 ways to hold a cube: each top colour with its 4 neighbouring front colours", () => {
    expect(ORIENTATIONS).toHaveLength(24);
    expect(new Set(ORIENTATIONS.map((o) => `${o.top}/${o.front}`)).size).toBe(24);
    for (const top of STICKER_COLORS) {
      const fronts = frontsFor(top);
      expect(fronts).toHaveLength(4);
      expect(fronts).not.toContain(top);
      expect(fronts).not.toContain(OPPOSITE[top]);
    }
  });

  it("keeps the identity for yellow top, green front", () => {
    expect(HOME_MAP).toEqual(HOME);
  });

  it("matches the standard colour scheme: white top, green front has red on the right", () => {
    expect(colorMapFor({ top: "white", front: "green" })).toEqual({ U: "white", D: "yellow", F: "green", B: "blue", R: "red", L: "orange" });
    expect(colorMapFor({ top: "yellow", front: "red" }).R).toBe("green");
  });

  it("every mapping is a proper rotation (opposites stay opposite, handedness kept)", () => {
    for (const o of ORIENTATIONS) {
      const m = o.map;
      expect(new Set(Object.values(m)).size).toBe(6);
      expect(m.D).toBe(OPPOSITE[m.U]);
      expect(m.B).toBe(OPPOSITE[m.F]);
      expect(m.L).toBe(OPPOSITE[m.R]);
      // up × front = right, checked on the colours' home normals (independent of the move engine).
      expect(cross(FACE_NORMALS[faceOf(m.U)], FACE_NORMALS[faceOf(m.F)])).toEqual([...FACE_NORMALS[faceOf(m.R)]]);
    }
  });

  it("drawn colours equal a real cube held that way after the setup, for every case and every orientation", () => {
    for (const c of ALL_CASES) {
      const setup = invertAlg(c.algs[0]!);
      const home = fromAlg(setup);
      ROTATIONS.forEach((rot, k) => {
        const map = ORIENTATIONS[k]!.map;
        // Hold the solved cube rotated, then apply the setup (moves are relative to how it's held).
        const physical = apply(fromAlg(rot), setup);
        for (let i = 0; i < 54; i++) expect(map[colorAt(home, i)]).toBe(HOME[colorAt(physical, i)]);
      });
    }
  });

  it("rejects impossible orientations", () => {
    expect(isValidOrientation({ top: "yellow", front: "white" })).toBe(false);
    expect(() => colorMapFor({ top: "green", front: "green" })).toThrow();
  });

  it("random orientations use only the chosen top colours", () => {
    let seed = 1;
    const rng = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
    const seen = new Set<string>();
    for (let i = 0; i < 400; i++) {
      const o = randomOrientation(["white", "red"], rng);
      expect(["white", "red"]).toContain(o.top);
      expect(isValidOrientation(o)).toBe(true);
      seen.add(`${o.top}/${o.front}`);
    }
    expect(seen.size).toBe(8); // both tops with all 4 fronts
    expect(randomOrientation([], rng).top).toBe("yellow");
  });

  it("parses the top-colour URL list", () => {
    expect(parseTops(null)).toEqual(["yellow"]);
    expect(parseTops("white,yellow,pink")).toEqual(["yellow", "white"]);
    expect(parseTops("")).toEqual(["yellow"]);
    expect(parseTops(STICKER_COLORS.join(","))).toHaveLength(6);
  });
});

describe("results by top colour", () => {
  const rec = (n: number, caseId: string, correct: boolean, ms: number, top?: StickerColor): RecognitionAttempt => ({
    id: `r${n}`, sessionId: "s", caseId, answerId: correct ? caseId : "PLL-H", correct, durationMs: ms, timestamp: n,
    ...(top ? { top, front: frontsFor(top)[0]! } : {}),
  });
  const att = (n: number, caseId: string, ms: number, top?: StickerColor): Attempt => ({
    id: `a${n}`, sessionId: "s", caseId, algorithmId: "x", alg: "R U", moves: 10, setup: null, durationMs: ms, status: "success", timestamp: n,
    ...(top ? { top, front: frontsFor(top)[0]! } : {}),
  });

  it("counts older records without a colour as yellow on top, and splits by set", () => {
    expect(topOf({})).toBe("yellow");
    const res = analyseByColor("PLL", {
      recognition: [rec(1, "PLL-T", true, 1000), rec(2, "PLL-T", true, 2000, "white"), rec(3, "PLL-Jb", false, 3000, "white"), rec(4, "OLL-27", true, 500, "red")],
      attempts: [att(1, "PLL-T", 2000), att(2, "PLL-T", 4000, "white"), att(3, "OLL-27", 1000, "red")],
    });
    expect(res.map((r) => r.color)).toEqual(["yellow", "white"]);
    expect(res[0]).toMatchObject({ answers: 1, correct: 1, accuracy: 1, recognitionMs: 1000, attempts: 1, meanMs: 2000, tps: 5 });
    expect(res[1]).toMatchObject({ answers: 2, correct: 1, accuracy: 0.5, recognitionMs: 2000, attempts: 1, meanMs: 4000, tps: 2.5 });
  });
});
