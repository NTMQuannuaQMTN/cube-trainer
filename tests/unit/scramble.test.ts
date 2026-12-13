import { describe, expect, it } from "vitest";
import { fromAlg, SOLVED } from "../../src/cube/facelets";
import { checkScramble, isStoredScramble, MAX_SCRAMBLE_MOVES, netCells, SCRAMBLE_COLORS } from "../../src/review/scramble";
import { buildDemoData } from "../../src/storage/demo";

const OFFICIAL = "D2 F2 U' B2 R2 U F2 D' L2 U2 R' B' D' F' L' U F2 R' B U'";

describe("checkScramble", () => {
  it("normalises spacing, curly quotes, brackets and R2' style doubles", () => {
    const c = checkScramble("  R  U2' F’ (L) D2\nB'2 ");
    expect(c).toMatchObject({ ok: true, scramble: "R U2 F' L D2 B2", moves: 6, short: true });
  });

  it("accepts an official-length scramble and gives the scrambled state", () => {
    const c = checkScramble(OFFICIAL);
    expect(c.ok).toBe(true);
    if (!c.ok) return;
    expect(c).toMatchObject({ scramble: OFFICIAL, moves: 20, short: false });
    expect(c.state).toEqual(fromAlg(OFFICIAL));
  });

  it.each([
    ["", /Enter the scramble/],
    ["   ", /Enter the scramble/],
    ["R u F", /"u" isn't a face turn\. Use capital letters/],
    ["R Rw U", /"Rw".*wide turns/],
    ["R M U", /"M".*slice turns/],
    ["x R U", /"x".*rotations/],
    ["R U3", /"U3" isn't a face turn/],
    ["R R'", /leave the cube solved/],
    ["U U U U", /leave the cube solved/],
    [Array(MAX_SCRAMBLE_MOVES + 1).fill("R").join(" "), /51 moves/],
  ])("rejects %j", (text, msg) => {
    const c = checkScramble(text);
    expect(c.ok).toBe(false);
    if (!c.ok) expect(c.message).toMatch(msg);
  });

  it("only trusts stored values already in normal form", () => {
    expect(isStoredScramble(OFFICIAL)).toBe(true);
    expect(isStoredScramble("R  U")).toBe(false);
    expect(isStoredScramble("R U2'")).toBe(false);
    expect(isStoredScramble("r U")).toBe(false);
    expect(isStoredScramble(undefined)).toBe(false);
  });

  it("the demo scramble is valid", () => {
    const r = buildDemoData(0).reviews.find((x) => x.scramble);
    expect(r && isStoredScramble(r.scramble)).toBe(true);
  });
});

describe("netCells", () => {
  const at = (cells: ReturnType<typeof netCells>, row: number, col: number) => cells.find((c) => c.row === row && c.col === col)!.color;
  const strip = (cells: ReturnType<typeof netCells>, row: number, cols: number[]) => cols.map((c) => at(cells, row, c));

  it("lays out 54 distinct stickers on a 12×9 cross", () => {
    const cells = netCells(SOLVED);
    expect(cells).toHaveLength(54);
    expect(new Set(cells.map((c) => `${c.row},${c.col}`)).size).toBe(54);
    for (const c of cells) expect(c.row < 9 && c.col < 12).toBe(true);
  });

  it("uses scrambling orientation: white top, green front, red right", () => {
    expect(SCRAMBLE_COLORS).toMatchObject({ U: "white", D: "yellow", F: "green", B: "blue", R: "red", L: "orange" });
    const cells = netCells(SOLVED);
    expect(at(cells, 1, 4)).toBe("white"); // U centre
    expect(at(cells, 4, 1)).toBe("orange"); // L
    expect(at(cells, 4, 4)).toBe("green"); // F
    expect(at(cells, 4, 7)).toBe("red"); // R
    expect(at(cells, 4, 10)).toBe("blue"); // B
    expect(at(cells, 7, 4)).toBe("yellow"); // D
  });

  it("U turns the side faces' top rows the right way round", () => {
    // U (clockwise from above): front's top row goes to the left face, right's to the front, and so on.
    const cells = netCells(fromAlg("U"));
    expect(strip(cells, 3, [0, 1, 2])).toEqual(["green", "green", "green"]); // L top row
    expect(strip(cells, 3, [3, 4, 5])).toEqual(["red", "red", "red"]); // F top row
    expect(strip(cells, 3, [6, 7, 8])).toEqual(["blue", "blue", "blue"]); // R top row
    expect(strip(cells, 3, [9, 10, 11])).toEqual(["orange", "orange", "orange"]); // B top row
  });

  it("R moves the front's right column up and the bottom's to the front", () => {
    const cells = netCells(fromAlg("R"));
    for (const row of [0, 1, 2]) expect(at(cells, row, 5)).toBe("green"); // U right column ← F
    for (const row of [3, 4, 5]) expect(at(cells, row, 5)).toBe("yellow"); // F right column ← D
    for (const row of [6, 7, 8]) expect(at(cells, row, 5)).toBe("blue"); // D right column ← B
    for (const row of [3, 4, 5]) expect(at(cells, row, 9)).toBe("white"); // B left column ← U (B is seen from behind)
    // Edges that meet across a fold stay together: U's front-right corner (row 2, col 5) touches F (row 3, col 5).
    expect(at(cells, 2, 5)).toBe("green");
    expect(at(cells, 3, 5)).toBe("yellow");
  });

  it("F turns the stickers bordering the front face", () => {
    // F clockwise: U's bottom row ← L's right column (orange), R's left column ← U's bottom row (white).
    const cells = netCells(fromAlg("F"));
    expect(strip(cells, 2, [3, 4, 5])).toEqual(["orange", "orange", "orange"]);
    for (const row of [3, 4, 5]) expect(at(cells, row, 6)).toBe("white");
    for (const row of [3, 4, 5]) expect(at(cells, row, 2)).toBe("yellow"); // L right column ← D top row
    expect(strip(cells, 6, [3, 4, 5])).toEqual(["red", "red", "red"]); // D top row ← R left column
  });
});
