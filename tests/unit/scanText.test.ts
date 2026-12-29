import { describe, expect, it } from "vitest";
import { applyToTypedText, readChars, readingToText, readText, type ReadChar, type Resolution } from "../../src/review/scanText";

const moves = (text: string, ctx: "scramble" | "moves" = "moves") => readText(text, ctx).tokens.map((t) => t.move);
const statuses = (text: string, ctx: "scramble" | "moves" = "moves") => readText(text, ctx).tokens.map((t) => t.status);

/** Characters as a scanner would hand them over. */
const scanned = (text: string, score = 0.9, doubt: Record<number, string[]> = {}): ReadChar[] =>
  [...text].map((ch, i) => ({ ch, score: ch === " " ? null : score, unsure: i in doubt, alts: doubt[i] ?? [] }));

describe("reading typed text", () => {
  it("normalises equivalent notation without flags", () => {
    const r = readText("R’ U2' F'2 Rw (x) y2 M'", "moves");
    expect(r.tokens.map((t) => t.move)).toEqual(["R'", "U2", "F2", "r", "x", "y2", "M'"]);
    expect(r.tokens.every((t) => t.status === "ok")).toBe(true);
    expect(r.tokens.every((t) => t.score === null)).toBe(true); // typed: no confidence, never a made-up number
  });

  it("splits moves written without spaces", () => {
    expect(moves("RU2F'D", "scramble")).toEqual(["R", "U2", "F'", "D"]);
  });

  it("flags ' read as 1 with both readings to choose from, never deciding", () => {
    const t = readText("R1", "scramble").tokens[0]!;
    expect(t).toMatchObject({ status: "unsure", move: "R'", options: ["R'", "R"] });
    expect(t.reasons.join(" ")).toMatch(/misread ' \(prime\)/);
  });

  it("flags look-alikes: | and l for ', Z for 2, 8 for B, R3", () => {
    expect(statuses("F| Ll UZ 82 R3", "scramble")).toEqual(["unsure", "unsure", "unsure", "unsure", "unsure"]);
    expect(moves("F| Ll UZ 82 R3", "scramble")).toEqual(["F'", "L'", "U2", "B2", "R'"]);
  });

  it("in a move list, l right after a letter may also be a wide l: both offered", () => {
    expect(readText("Rl", "moves").tokens[0]!.options).toEqual(["R'", "R l", "R"]);
  });

  it("a 2 standing apart is read with its letter, and flagged", () => {
    const r = readText("U 2 R", "scramble");
    expect(r.tokens.map((t) => [t.move, t.status])).toEqual([["U2", "unsure"], ["R", "ok"]]);
    expect(r.tokens[0]!.reasons.join(" ")).toMatch(/stood apart/);
  });

  it("scrambles: lowercase is flagged (wide turn) with the capital offered; wide, slice, rotation are invalid", () => {
    expect(readText("u", "scramble").tokens[0]).toMatchObject({ status: "unsure", move: "U" });
    expect(readText("u", "scramble").tokens[0]!.reasons[0]).toMatch(/"u" isn't a face turn/);
    for (const x of ["Rw2", "M", "x", "Q", "R4"]) expect(readText(x, "scramble").tokens[0], x).toMatchObject({ status: "invalid", move: null });
  });

  it("move lists keep times and lines; unreadable times are invalid, not half-read", () => {
    const r = readText("R@1.5 U'@0:01.62\n// comment\nF@3.x1", "moves");
    expect(r.tokens.map((t) => [t.move, t.t, t.line])).toEqual([["R", 1.5, 0], ["U'", 1.62, 0], [null, null, 2]]);
    expect(r.tokens[2]!.status).toBe("invalid");
  });

  it("empty input gives no tokens", () => {
    expect(readText("", "scramble").tokens).toEqual([]);
    expect(readText(" ( , ) ", "scramble").tokens).toEqual([]);
    expect(readText("// cross", "moves").tokens).toEqual([]);
  });
});

describe("reading scanned characters", () => {
  it("carries the scanner's score; a doubtful character makes its move unsure, with the alternatives as options", () => {
    const r = readChars([{ chars: scanned("R U'", 0.88, { 2: ["D", "0"] }) }], "scramble", "scan");
    expect(r.tokens.map((t) => [t.move, t.status, t.score])).toEqual([["R", "ok", 0.88], ["U'", "unsure", 0.88]]);
    expect(r.tokens[1]!.options).toEqual(["U'", "D'"]);
    expect(r.tokens[1]!.reasons.join(" ")).toMatch(/wasn't sure of "U"/);
  });

  it("a runner-up that can't stand there is no reason for doubt; the scanner's own choice is never swapped", () => {
    // D with 0 close behind: 0 can't start a move, so D stands.
    const d: ReadChar = { ch: "D", score: 0.89, unsure: true, alts: ["0"], ranking: [{ ch: "D", score: 0.89 }, { ch: "0", score: 0.87 }], firm: true };
    expect(readChars([{ chars: [d] }], "scramble", "scan").tokens[0]).toMatchObject({ move: "D", status: "ok" });
    // B with 8 close behind stays in doubt: 8 is a known look-alike for B where a move starts.
    const b: ReadChar = { ch: "B", score: 0.89, unsure: true, alts: ["8"], ranking: [{ ch: "B", score: 0.89 }, { ch: "8", score: 0.87 }], firm: true };
    expect(readChars([{ chars: [b] }], "scramble", "scan").tokens[0]).toMatchObject({ move: "B", status: "unsure" });
    // A doubt of another kind (a poor match) always stands.
    const low: ReadChar = { ...d, firm: false };
    expect(readChars([{ chars: [low] }], "scramble", "scan").tokens[0]!.status).toBe("unsure");
  });

  it("digits standing apart after a time are joined to it, and flagged (regression: a narrow 1 in a wide font)", () => {
    const r = readChars([{ chars: scanned("D2@3.1 8 L@3.29") }], "moves", "scan");
    expect(r.tokens.map((t) => [t.move, t.t, t.status])).toEqual([["D2", 3.18, "unsure"], ["L", 3.29, "ok"]]);
  });
});

describe("back to text", () => {
  it("writes decisions in; undecided doubtful moves stay as read", () => {
    const r = readText("R1 U F|", "scramble");
    expect(readingToText(r)).toBe("R1 U F|");
    const d = new Map<number, Resolution>([[0, { kind: "use", text: "R'" }], [2, { kind: "keep" }]]);
    expect(readingToText(r, d)).toBe("R' U F'");
  });

  it("applies decisions to typed text in place, keeping comments, lines and times", () => {
    const text = "x2 // inspection\nR1@2.10 U@2.21 // cross\nF B@3";
    const r = readText(text, "moves");
    const d = new Map<number, Resolution>([[1, { kind: "keep" }], [4, { kind: "use", text: "" }]]);
    expect(applyToTypedText(text, r, d)).toBe("x2 // inspection\nR'@2.10 U@2.21 // cross\nF ");
  });
});
