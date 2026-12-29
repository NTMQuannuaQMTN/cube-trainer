/**
 * Reading moves from characters: a scramble or a move list, whether typed
 * or read from an image by the scanner (src/review/ocr/).
 *
 * Every move comes out with a status:
 *   ok      — reads as one move, legal here, and every character was sure;
 *   unsure  — there is a best reading, but it is a guess the person must
 *             confirm (a confusable character such as 1 for ', a 2 standing
 *             apart, a character the scanner wasn't sure of);
 *   invalid — not a move that can be used here (Q, Rw in a scramble, a time
 *             that can't be read). No reading is offered as the answer.
 * Nothing unsure is ever taken silently: the best reading is shown with the
 * reason and the other options, and only the person's choice clears it.
 *
 * Confidence: characters from the scanner carry its match score (how closely
 * the shape matched the nearest letter, 0–1; not a calibrated probability).
 * Typed characters carry none (null), and are shown as "typed", never with a
 * made-up number.
 */
import { parseTimeInput } from "./markers";

export type ReadContext = "scramble" | "moves";
export type ReadSource = "scan" | "typed";

export interface ReadChar {
  ch: string;
  /** Scanner match score in [0, 1]; null for typed text (there is no confidence to give). */
  score: number | null;
  /** The scanner wasn't sure: another character fitted nearly as well. */
  unsure: boolean;
  /** Characters it could be instead, best first (scans only). */
  alts: string[];
  /** Offset in the typed text (typed only). */
  pos?: number;
  /** Scans: the best matches with their scores, so the reader can judge closeness among characters that fit the position. */
  ranking?: { ch: string; score: number }[];
  /**
   * Scans: false when the scanner had a doubt the position can't settle (a poor match, a blob cut
   * in two or too wide); true when its only doubt was a close runner-up.
   */
  firm?: boolean;
}

/** Closeness threshold used when re-judging a scanned character in its position (same as the scanner's). */
export const CLOSE_RATIO = 0.95;

const BASE_CLASSES = new Set([..."URFDLBurfdlbMESxyz8"]);
const MOD_CLASSES = new Set(["'", "2", "3", "1", "w"]);
const TIME_CLASSES = new Set([..."0123456789.:"]);

/**
 * A scanned character judged where it stands: a runner-up that can't occur
 * here (an 8 where a move starts, a D inside a time) is no reason for doubt.
 * The scanner's own first choice is never replaced, only the doubt re-judged;
 * doubts of other kinds (a poor match, a cut blob) always stand.
 */
function inPosition(c: ReadChar, allowed: Set<string>): ReadChar {
  if (!c.unsure || c.firm === false || !c.ranking?.length || c.score === null) return c;
  if (!allowed.has(c.ch)) return c;
  const rival = c.ranking.find((r) => r.ch !== c.ch && allowed.has(r.ch));
  const close = rival !== undefined && rival.score >= CLOSE_RATIO * c.score;
  return { ...c, unsure: close, alts: c.alts.filter((a) => allowed.has(a)) };
}

export interface ReadLine {
  chars: ReadChar[];
}

export type TokenStatus = "ok" | "unsure" | "invalid";

export interface ReadToken {
  /** Position among the tokens (0-based); shown to people as move index + 1. */
  index: number;
  line: number;
  /** The characters as read. */
  raw: string;
  chars: ReadChar[];
  /** Best reading as normalised notation (R, R', R2, r, M, x …); null when there is none. */
  move: string | null;
  /** Video time after @ (seconds), if given and readable. */
  t: number | null;
  /** The time as written after @, if any. */
  timeText: string | null;
  /** Readings to choose from (normalised, best first); may hold two moves ("R l"). */
  options: string[];
  status: TokenStatus;
  /** Plain-language reasons for the status. */
  reasons: string[];
  /** Lowest scanner score among its characters; null when typed. */
  score: number | null;
  /** Offsets [start, end) in the typed text: whole token, and the move part without @time. */
  span?: [number, number];
  moveSpan?: [number, number];
}

export interface TextReading {
  context: ReadContext;
  source: ReadSource;
  tokens: ReadToken[];
  /** Number of lines with at least one token (move lists keep their lines). */
  lines: number;
}

/* ---------------- Characters from typed text ---------------- */

const QUOTES = /[’‘`´′ʹʼ‛]/g;

/** Typed text as characters with offsets; in move lists, // starts a comment. */
export function charsFromText(text: string, context: ReadContext): ReadLine[] {
  const out: ReadLine[] = [];
  let pos = 0;
  for (const raw of text.split("\n")) {
    const lineStart = pos;
    pos += raw.length + 1;
    const cut = context === "moves" ? raw.indexOf("//") : -1;
    const line = (cut >= 0 ? raw.slice(0, cut) : raw).replace(/\r$/, "");
    out.push({ chars: [...line].map((ch, i) => ({ ch: ch.replace(QUOTES, "'"), score: null, unsure: false, alts: [], pos: lineStart + i })) });
  }
  return out;
}

/** Read typed text. */
export function readText(text: string, context: ReadContext): TextReading {
  return readChars(charsFromText(text, context), context, "typed");
}

/* ---------------- The grammar ---------------- */

const OUTER = "URFDLB";
const WIDE = "urfdlb";
const SLICE = "MES";
const ROTATION = "xyz";
/** Characters that can start a move, plus look-alikes that can't but are read as one (8 → B). */
const BASE_LIKE = new Set([...OUTER, ...WIDE, ...SLICE, ...ROTATION, "X", "Y", "Z", "8"]);
/** Characters read as part of a turn amount right after a letter. */
const MOD_LIKE = new Set(["'", "0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "|", "I", "!", "l", "Z", "z"]);
const PRIME_LOOKALIKE: Record<string, string> = { "1": "1", "|": "|", I: "I", "!": "!", l: "l" };
const SEPARATORS = new Set([" ", "\t", "(", ")", "[", "]", "{", "}", ",", ";"]);
const DIGIT_LOOKALIKE: Record<string, string> = { o: "0", O: "0" };

interface Piece {
  kind: "move" | "orphan" | "junk";
  chars: ReadChar[];
  base?: ReadChar;
  wide?: ReadChar;
  mods: ReadChar[];
  timeChars: ReadChar[] | null;
  /** Whitespace (or nothing) before this piece. */
  spaced: boolean;
}

/** Split one line into pieces: moves, stray amounts ("2" on its own), and junk. */
function piecesOf(chars: ReadChar[]): Piece[] {
  const out: Piece[] = [];
  let i = 0;
  let spaced = true;
  const n = chars.length;
  while (i < n) {
    const c = chars[i]!;
    if (SEPARATORS.has(c.ch)) {
      spaced = true;
      i++;
      continue;
    }
    if (BASE_LIKE.has(c.ch)) {
      const p: Piece = { kind: "move", chars: [c], base: c, mods: [], timeChars: null, spaced };
      i++;
      if (i < n && chars[i]!.ch === "w") {
        p.wide = chars[i]!;
        p.chars.push(chars[i]!);
        i++;
      }
      while (i < n && MOD_LIKE.has(chars[i]!.ch) && !startsMove(chars, i)) {
        p.mods.push(chars[i]!);
        p.chars.push(chars[i]!);
        i++;
      }
      if (i < n && chars[i]!.ch === "@") {
        p.chars.push(chars[i]!);
        i++;
        p.timeChars = [];
        // A time runs to the next space; anything in it that isn't a digit makes it unreadable (flagged, never half-read).
        while (i < n && !SEPARATORS.has(chars[i]!.ch)) {
          p.timeChars.push(chars[i]!);
          p.chars.push(chars[i]!);
          i++;
        }
      }
      out.push(p);
      spaced = false;
      continue;
    }
    if (MOD_LIKE.has(c.ch)) {
      const p: Piece = { kind: "orphan", chars: [], mods: [], timeChars: null, spaced };
      while (i < n && MOD_LIKE.has(chars[i]!.ch) && !(p.mods.length && startsMove(chars, i))) {
        p.mods.push(chars[i]!);
        p.chars.push(chars[i]!);
        i++;
      }
      out.push(p);
      spaced = false;
      continue;
    }
    const p: Piece = { kind: "junk", chars: [], mods: [], timeChars: null, spaced };
    while (i < n && !SEPARATORS.has(chars[i]!.ch) && !BASE_LIKE.has(chars[i]!.ch)) {
      p.chars.push(chars[i]!);
      i++;
    }
    out.push(p);
    spaced = false;
  }
  return out;
}

/** l and z are moves of their own (wide l, rotation z) when a space or a letter's turn amount can't explain them. */
function startsMove(chars: ReadChar[], i: number): boolean {
  const c = chars[i]!.ch;
  if (c !== "l" && c !== "z" && c !== "Z") return false;
  // "l'" or "l2" or "z2": a letter followed by its own amount starts a move.
  const next = chars[i + 1]?.ch;
  return next === "'" || next === "2" || next === "w";
}

/** Re-judge a scanned move's characters in their positions (base letter, turn amount, time). */
function judgeInPosition(p: Piece) {
  const swap = new Map<ReadChar, ReadChar>();
  if (p.base) swap.set(p.base, inPosition(p.base, BASE_CLASSES));
  if (p.wide) swap.set(p.wide, inPosition(p.wide, MOD_CLASSES));
  for (const m of p.mods) swap.set(m, inPosition(m, MOD_CLASSES));
  for (const c of p.timeChars ?? []) swap.set(c, inPosition(c, TIME_CLASSES));
  const at = (c: ReadChar) => swap.get(c) ?? c;
  if (p.base) p.base = at(p.base);
  if (p.wide) p.wide = at(p.wide);
  p.mods = p.mods.map(at);
  if (p.timeChars) p.timeChars = p.timeChars.map(at);
  p.chars = p.chars.map(at);
}

/* ---------------- Reading pieces as moves ---------------- */

interface Interp {
  move: string | null;
  status: TokenStatus;
  reasons: string[];
  options: string[];
}

const amountSuffix = (amount: 1 | 2 | 3) => (amount === 2 ? "2" : amount === 3 ? "'" : "");

/** Turn amount from the characters after a letter. */
function readMods(mods: string, letter: string): { amount: 1 | 2 | 3 | null; unsure: string | null; alsoPlain: boolean; invalid: string | null } {
  if (mods === "") return { amount: 1, unsure: null, alsoPlain: false, invalid: null };
  let unsure: string | null = null;
  let alsoPlain = false;
  let norm = "";
  for (const m of mods) {
    if (m === "'" || m === "2") norm += m;
    else if (PRIME_LOOKALIKE[m]) {
      norm += "'";
      alsoPlain = true;
      unsure = `"${m}" after ${letter} is not a turn amount; it is usually a misread ' (prime).`;
    } else if (m === "Z" || m === "z") {
      norm += "2";
      unsure = `"${m}" after ${letter} is not a turn amount; it is usually a misread 2.`;
    } else if (m === "3") {
      norm += "'";
      unsure = `${letter}3 (three quarter turns) is the same as ${letter}', but 3 is rarely written: check it isn't a misread.`;
    } else return { amount: null, unsure: null, alsoPlain: false, invalid: `"${m}" after ${letter} is not a turn amount (use ', 2 or nothing).` };
  }
  if (norm === "'") return { amount: 3, unsure, alsoPlain, invalid: null };
  if (norm === "2" || norm === "2'" || norm === "'2") return { amount: 2, unsure, alsoPlain, invalid: null };
  if (norm === "''") return { amount: 2, unsure: `${letter}'' has two primes: read as ${letter}2, but check it.`, alsoPlain: false, invalid: null };
  return { amount: null, unsure: null, alsoPlain: false, invalid: `"${mods}" after ${letter} is not a turn amount (use ', 2 or nothing).` };
}

function interpret(p: Piece, context: ReadContext): Interp {
  const reasons: string[] = [];
  const raw = p.chars.map((c) => c.ch).join("");
  if (p.kind === "junk") {
    return { move: null, status: "invalid", reasons: [`"${raw}" isn't a move. ${context === "scramble" ? "Scrambles use U, D, R, L, F and B, optionally followed by ' or 2." : "Use turns like R U' F2, wide turns (Rw or r), slices M E S, or rotations x y z."}`], options: [] };
  }
  let status: TokenStatus = "ok";
  const options: string[] = [];
  let letter = p.base!.ch;
  // Look-alikes for a letter.
  if (letter === "8") {
    letter = "B";
    status = "unsure";
    reasons.push(`"8" isn't a move; a B fits here.`);
  }
  if (letter === "X" || letter === "Y" || letter === "Z") {
    const lower = letter.toLowerCase();
    if (context === "moves") {
      status = "unsure";
      reasons.push(`"${letter}": rotations are written lowercase (${lower}).`);
    }
    letter = lower;
  }
  let base = letter;
  if (p.wide) {
    if (!OUTER.includes(letter)) return { move: null, status: "invalid", reasons: [`"${raw}" isn't a move: only U D R L F B have wide turns.`], options: [] };
    base = letter.toLowerCase();
  }
  const mods = readMods(p.mods.map((c) => c.ch).join(""), letter);
  if (mods.invalid) return { move: null, status: "invalid", reasons: [`"${raw}": ${mods.invalid}`], options: [] };
  const amount = mods.amount!;
  if (mods.unsure) {
    status = "unsure";
    reasons.push(mods.unsure);
  }
  let move = base + amountSuffix(amount);

  if (context === "scramble") {
    if (p.wide) return { move: null, status: "invalid", reasons: [`"${raw}" is a wide turn; scrambles for 3×3 don't use wide turns.`], options: [letter + amountSuffix(amount)] };
    if (SLICE.includes(base)) return { move: null, status: "invalid", reasons: [`"${raw}" is a slice turn; scrambles for 3×3 don't use slice turns.`], options: [] };
    if (ROTATION.includes(base)) return { move: null, status: "invalid", reasons: [`"${raw}" is a cube rotation; scrambles don't include rotations.`], options: [] };
    if (WIDE.includes(base)) {
      const upper = base.toUpperCase() + amountSuffix(amount);
      status = "unsure";
      reasons.push(`"${base}" isn't a face turn: lowercase is a wide turn, which scrambles don't use. If you meant ${base.toUpperCase()}, choose it.`);
      move = upper;
    }
  }
  options.push(move);
  if (mods.alsoPlain) {
    const plain = move.replace(/'$/, "");
    if (p.mods.some((c) => c.ch === "l") && context === "moves") options.push(`${plain} l`);
    options.push(plain);
  }

  // Time.
  if (p.timeChars) {
    const text = p.timeChars.map((c) => DIGIT_LOOKALIKE[c.ch] ?? (/[0-9.:]/.test(c.ch) ? c.ch : (c.alts.find((a) => /[0-9.:]/.test(a)) ?? c.ch))).join("");
    const swapped = p.timeChars.some((c) => !/[0-9.:]/.test(c.ch));
    if (parseTimeInput(text) === null) return { move: null, status: "invalid", reasons: [`"${raw}": the time after @ can't be read (expected seconds like 3.21).`], options: [move] };
    if (swapped) {
      status = "unsure";
      reasons.push(`The time was read as ${text}, but not every character looked like a digit.`);
    }
  }
  return { move, status, reasons, options: [...new Set(options)] };
}

function timeOf(p: Piece): { t: number | null; text: string | null } {
  if (!p.timeChars) return { t: null, text: null };
  const text = p.timeChars.map((c) => DIGIT_LOOKALIKE[c.ch] ?? (/[0-9.:]/.test(c.ch) ? c.ch : (c.alts.find((a) => /[0-9.:]/.test(a)) ?? c.ch))).join("");
  return { t: parseTimeInput(text), text };
}

const minScore = (chars: ReadChar[]): number | null => {
  const s = chars.map((c) => c.score).filter((v): v is number => v !== null);
  return s.length ? Math.min(...s) : null;
};

function spanOf(chars: ReadChar[]): [number, number] | undefined {
  const pos = chars.map((c) => c.pos).filter((v): v is number => v !== undefined);
  return pos.length ? [Math.min(...pos), Math.max(...pos) + 1] : undefined;
}

/** Read characters (from a scan or typed) as moves, with a status for each. */
export function readChars(lines: readonly ReadLine[], context: ReadContext, source: ReadSource): TextReading {
  const tokens: ReadToken[] = [];
  let lineCount = 0;
  lines.forEach((line, li) => {
    const pieces = piecesOf(line.chars);
    let any = false;
    for (const p of pieces) {
      // Digits standing apart just after a time ("R@3.1 8"): most likely one time with a wide gap (a narrow 1).
      const prevTok = tokens[tokens.length - 1];
      const rawP = p.chars.map((c) => c.ch).join("");
      if (prevTok && prevTok.line === li && prevTok.timeText !== null && prevTok.t !== null && /^[0-9.:]+$/.test(rawP)) {
        const joined = prevTok.timeText + rawP;
        const t = parseTimeInput(joined);
        if (t !== null) {
          Object.assign(prevTok, {
            raw: `${prevTok.raw} ${rawP}`,
            chars: [...prevTok.chars, ...p.chars],
            t,
            timeText: joined,
            status: prevTok.status === "invalid" ? "invalid" : ("unsure" as const),
            reasons: [...prevTok.reasons, `"${rawP}" stood apart from the time ${prevTok.timeText}; read together as ${joined}.`],
            score: minScore([...prevTok.chars, ...p.chars]),
            span: spanOf([...prevTok.chars, ...p.chars]),
          });
          continue;
        }
      }
      if (p.kind === "orphan") {
        const prev = tokens[tokens.length - 1];
        const amount = p.mods.map((c) => c.ch).join("");
        // A stray amount just after a move on the same line, which had none: read them together, and say so.
        if (prev && prev.line === li && prev.status !== "invalid" && prev.move && /^[A-Za-z]$/.test(prev.move) && prev.timeText === null) {
          const joined: Piece = { kind: "move", chars: [...prev.chars, ...p.chars], base: prev.chars[0], wide: prev.chars[1]?.ch === "w" ? prev.chars[1] : undefined, mods: p.mods, timeChars: null, spaced: true };
          const r = interpret(joined, context);
          if (r.move) {
            const alone = prev.move;
            Object.assign(prev, {
              raw: `${prev.raw} ${amount}`,
              chars: joined.chars,
              move: r.move,
              options: [...new Set([...r.options, alone])],
              status: "unsure" as const,
              reasons: [...prev.reasons, ...r.reasons, `"${amount}" stood apart from ${alone}; read together as ${r.move}.`],
              score: minScore(joined.chars),
              span: spanOf(joined.chars),
              moveSpan: spanOf(joined.chars),
            });
            continue;
          }
        }
        const s = spanOf(p.chars);
        tokens.push({ index: tokens.length, line: li, raw: amount, chars: p.chars, move: null, t: null, timeText: null, options: [], status: "invalid", reasons: [`"${amount}" on its own isn't a move (a turn amount needs a letter before it).`], score: minScore(p.chars), span: s, moveSpan: s });
        any = true;
        continue;
      }
      if (p.kind === "move" && source === "scan") judgeInPosition(p);
      const r = interpret(p, context);
      const { t, text } = timeOf(p);
      const unsureChars = p.chars.filter((c) => c.unsure);
      const reasons = [...r.reasons];
      let status = r.status;
      if (unsureChars.length && status !== "invalid") {
        status = "unsure";
        for (const c of unsureChars) reasons.push(`The scan wasn't sure of "${c.ch}"${c.alts.length ? ` (it could be ${c.alts.slice(0, 3).map((a) => `"${a}"`).join(" or ")})` : ""}.`);
      }
      const options = [...r.options];
      if (unsureChars.length) {
        // Readings with each doubtful character swapped for its alternatives.
        for (const c of unsureChars) {
          for (const alt of c.alts.slice(0, 3)) {
            const swapped = p.chars.map((x) => (x === c ? { ...x, ch: alt } : x));
            for (const q of piecesOf(swapped)) {
              if (q.kind !== "move") continue;
              const rr = interpret(q, context);
              if (rr.move && rr.status !== "invalid") options.push(rr.move);
            }
          }
        }
      }
      const moveChars = p.timeChars ? p.chars.slice(0, p.chars.length - p.timeChars.length - 1) : p.chars;
      tokens.push({
        index: tokens.length,
        line: li,
        raw: p.chars.map((c) => c.ch).join(""),
        chars: p.chars,
        move: status === "invalid" ? null : r.move,
        t: status === "invalid" ? null : t,
        timeText: text,
        options: [...new Set(options)],
        status,
        reasons,
        score: minScore(p.chars),
        span: spanOf(p.chars),
        moveSpan: spanOf(moveChars),
      });
      any = true;
    }
    if (any) lineCount++;
  });
  return { context, source, tokens, lines: lineCount };
}

/* ---------------- Back to text ---------------- */

/** A person's decision for one token: a replacement reading ("" removes it), or keeping the reading shown. */
export type Resolution = { kind: "use"; text: string } | { kind: "keep" };

const tokenText = (tok: ReadToken, move: string) => (move === "" ? "" : tok.timeText !== null && tok.t !== null && !move.includes("@") ? `${move}@${tok.timeText}` : move);

/**
 * The reading as text, one line per line read, with the person's decisions
 * applied. Tokens still unsure or invalid and not decided are written as read
 * (raw), so nothing is guessed on the person's behalf.
 */
export function readingToText(reading: TextReading, decisions: ReadonlyMap<number, Resolution> = new Map()): string {
  const byLine = new Map<number, string[]>();
  for (const tok of reading.tokens) {
    const d = decisions.get(tok.index);
    let out: string;
    if (d?.kind === "use") out = tokenText(tok, d.text);
    else if (d?.kind === "keep" && tok.move) out = tokenText(tok, tok.move);
    else if (tok.status === "ok" && tok.move) out = tokenText(tok, tok.move);
    else out = tok.raw;
    if (!out) continue;
    byLine.set(tok.line, [...(byLine.get(tok.line) ?? []), out]);
  }
  const sep = reading.context === "moves" ? "\n" : " ";
  return [...byLine.keys()].sort((a, b) => a - b).map((k) => byLine.get(k)!.join(" ")).join(sep);
}

/**
 * Apply decisions to the typed text in place, so comments, line breaks and
 * times are kept. Replacements touch only the move part of a token (its
 * @time stays) unless the replacement carries its own @time.
 */
export function applyToTypedText(text: string, reading: TextReading, decisions: ReadonlyMap<number, Resolution>): string {
  const edits: { from: number; to: number; by: string }[] = [];
  for (const tok of reading.tokens) {
    const d = decisions.get(tok.index);
    if (!d || !tok.span) continue;
    const move = d.kind === "use" ? d.text : tok.move;
    if (move === null) continue;
    if (move === "") {
      // Remove the token and one space after it.
      let to = tok.span[1];
      if (text[to] === " ") to++;
      edits.push({ from: tok.span[0], to, by: "" });
    } else if (move.includes("@") || !tok.moveSpan) edits.push({ from: tok.span[0], to: tok.span[1], by: move });
    else edits.push({ from: tok.moveSpan[0], to: tok.moveSpan[1], by: move });
  }
  edits.sort((a, b) => b.from - a.from);
  let out = text;
  for (const e of edits) out = out.slice(0, e.from) + e.by + out.slice(e.to);
  return out;
}

/** Does the token still need the person's decision? */
export const needsDecision = (tok: ReadToken) => tok.status !== "ok";
