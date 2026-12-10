/**
 * Local algorithm checker. Everything here runs in the browser:
 *   1. a cube simulation decides whether an algorithm solves a case, and
 *   2. a small, rule-based move-cost model compares it with the reference.
 * It is not a machine-learning or language model and makes no network
 * requests. The cost model is a rough heuristic, not a measurement: the user's
 * own timed attempts with each algorithm are the real test.
 */
import { formatMoves, invertAlg, parseAlg, type Move } from "../cube/cube";
import { apply, f2lSolved, isIdentity, llOriented, normalizeRotation, SOLVED } from "../cube/facelets";
import { readLastLayer, type TrainingCase } from "./cases";

export const MAX_ALG_MOVES = 60;

const ROTATIONS = new Set(["x", "y", "z"]);
const SLICES = new Set(["M", "E", "S"]);

export interface AlgMetrics {
  /** Slice turn metric: every face, wide or slice turn counts 1; rotations 0. Used for TPS. */
  stm: number;
  /** Half turn metric: slices count 2; rotations 0. */
  htm: number;
  /** Quarter turn metric: half turns count 2; slices double. */
  qtm: number;
  /** Execution turn metric: every move including rotations counts 1. */
  etm: number;
  rotations: number;
  /** Distinct move letters used, e.g. ["R", "U", "F"]. */
  moveSet: string[];
  /** Moves most people find awkward at speed (B, D, S, E, b, d). */
  awkward: number;
  /** Heuristic execution cost (see COST). Lower is easier. */
  cost: number;
}

/**
 * Per-move cost weights for the heuristic. Chosen as plain, documented rules
 * of thumb for two-handed solving: R/U/r turns are cheapest; L, F, D and M are
 * a little slower; B, S and E are slow; rotations cost a pause.
 */
export const COST: Record<string, number> = {
  R: 1, U: 1, r: 1.1, L: 1.15, l: 1.25, F: 1.3, D: 1.3, M: 1.3, f: 1.45, u: 1.45, d: 1.6, B: 1.9, b: 2, S: 1.9, E: 1.9,
  x: 1.5, y: 1.5, z: 1.8,
};
export const DOUBLE_TURN_FACTOR = 1.45;
/** U2 is usually a quick double flick. */
export const U2_FACTOR = 1.25;

export function metrics(alg: string): AlgMetrics {
  const moves = parseAlg(alg);
  let stm = 0, htm = 0, qtm = 0, rotations = 0, awkward = 0, cost = 0;
  const set = new Set<string>();
  for (const m of moves) {
    const half = m.amount === 2;
    if (ROTATIONS.has(m.base)) {
      rotations++;
    } else {
      stm++;
      const slice = SLICES.has(m.base);
      htm += slice ? 2 : 1;
      qtm += (half ? 2 : 1) * (slice ? 2 : 1);
      set.add(m.base);
      if (["B", "D", "S", "E", "b", "d"].includes(m.base)) awkward++;
    }
    const base = COST[m.base] ?? 1.5;
    cost += half ? base * (m.base === "U" ? U2_FACTOR : DOUBLE_TURN_FACTOR) : base;
  }
  return { stm, htm, qtm, etm: moves.length, rotations, moveSet: [...set].sort(), awkward, cost: Math.round(cost * 10) / 10 };
}

/** Canonical spelling: parses and re-formats (R2' → R2, Rw → r, brackets dropped). */
export function normalizeAlg(alg: string): string {
  return formatMoves(parseAlg(alg));
}

/**
 * Identity used to group attempts as "the same algorithm": canonical spelling
 * with leading/trailing U turns removed (those are just adjustments).
 */
export function algorithmKey(alg: string): string {
  const moves = parseAlg(alg);
  let a = 0;
  let b = moves.length;
  while (a < b && moves[a]!.base === "U") a++;
  while (b > a && moves[b - 1]!.base === "U") b--;
  return formatMoves(moves.slice(a, b));
}

export type ParseResult = { ok: true; moves: Move[] } | { ok: false; message: string };

export function tryParse(alg: string): ParseResult {
  const trimmed = alg.trim();
  if (!trimmed) return { ok: false, message: "Enter an algorithm." };
  try {
    const moves = parseAlg(trimmed);
    if (moves.length > MAX_ALG_MOVES) return { ok: false, message: `That's over ${MAX_ALG_MOVES} moves — too long to check.` };
    return { ok: true, moves };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Couldn't read that.";
    return { ok: false, message: `${msg}. Use standard notation: R U R' U', R2, r or Rw, M E S, x y z.` };
  }
}

const AUF = ["", "U", "U2", "U'"] as const;

export interface SolveCheck {
  solves: boolean;
  /** Turn of the top layer needed before starting, if the algorithm starts from another angle. */
  preAuf: (typeof AUF)[number] | null;
  /** PLL only: turn of the top layer needed at the end. */
  postAuf: (typeof AUF)[number] | null;
  /** What the algorithm does instead, when it doesn't solve the case. */
  problem: string | null;
}

/** Does `alg` solve case `c`, possibly from another angle (pre-AUF)? */
export function checkSolves(c: TrainingCase, alg: string): SolveCheck {
  for (const pre of AUF) {
    const end = normalizeRotation(apply(c.state, `${pre} ${alg}`));
    if (!end || !f2lSolved(end)) continue;
    if (c.set === "OLL") {
      if (llOriented(end)) return { solves: true, preAuf: pre, postAuf: null, problem: null };
      continue;
    }
    for (const post of AUF) {
      if (isIdentity(apply(end, post))) return { solves: true, preAuf: pre, postAuf: post, problem: null };
    }
  }
  return { solves: false, preAuf: null, postAuf: null, problem: describeEffect(c, alg) };
}

/** Plain-language description of what an algorithm actually does, for feedback. */
function describeEffect(c: TrainingCase, alg: string): string {
  const reached = normalizeRotation(apply(c.state, alg));
  if (!reached) return "It leaves the centres turned (unbalanced slice moves), so the cube isn't in a solvable-by-AUF position.";
  if (!f2lSolved(reached)) return "It disturbs the first two layers when run from this case.";
  // What case does this algorithm solve on its own?
  const solvesState = normalizeRotation(apply(SOLVED, invertAlg(alg)));
  const own = solvesState ? readLastLayer(solvesState) : null;
  if (own && (own.kind === "oll" || own.kind === "pll")) {
    return `It keeps F2L intact, but it solves ${own.case.name}${own.case.nickname ? ` (${own.case.nickname})` : ""}, not ${c.name}.`;
  }
  const after = readLastLayer(reached);
  if (after.kind === "oll") return `It keeps F2L intact, but leaves the top unoriented (${after.case.name}).`;
  if (after.kind === "pll" && c.set === "PLL") return `It keeps F2L intact, but leaves ${after.case.name}.`;
  return "It keeps F2L intact but doesn't solve this case.";
}

export type Verdict = "faster" | "similar" | "slower";

export interface Evaluation {
  check: SolveCheck;
  mine: AlgMetrics;
  reference: AlgMetrics;
  /** Only when the algorithm solves the case. */
  verdict: Verdict | null;
  /** Short, factual comparison points. */
  points: string[];
  /** True when it is the same algorithm as one already listed (ignoring spelling and AUFs). */
  sameAs: string | null;
}

const pct = (a: number, b: number) => Math.round(((a - b) / b) * 100);

export function evaluateAlg(c: TrainingCase, alg: string): Evaluation {
  const check = checkSolves(c, alg);
  const mine = metrics(alg);
  const reference = metrics(c.algs[0]!);
  const points: string[] = [];
  const key = algorithmKey(alg);
  const sameAs = c.algs.find((a) => algorithmKey(a) === key) ?? null;
  let verdict: Verdict | null = null;
  if (check.solves) {
    const d = mine.stm - reference.stm;
    points.push(
      d === 0
        ? `Same length as the reference: ${mine.stm} moves (STM).`
        : `${Math.abs(d)} move${Math.abs(d) === 1 ? "" : "s"} ${d < 0 ? "shorter" : "longer"} than the reference: ${mine.stm} vs ${reference.stm} (STM).`,
    );
    if (mine.rotations !== reference.rotations)
      points.push(`${mine.rotations} cube rotation${mine.rotations === 1 ? "" : "s"} vs ${reference.rotations} in the reference.`);
    if (mine.awkward > reference.awkward)
      points.push(`Uses ${mine.awkward} B/D/S/E-type move${mine.awkward === 1 ? "" : "s"}, which most people find slower to execute.`);
    else if (mine.awkward < reference.awkward) points.push(`Avoids ${reference.awkward - mine.awkward} B/D/S/E-type move(s) the reference uses.`);
    if (mine.moveSet.length <= 2) points.push(`Only ${mine.moveSet.join(" and ")} turns — usually easy to execute quickly.`);
    if (check.preAuf) points.push(`Starts from a different angle: do ${check.preAuf} first (or hold the cube turned).`);
    if (check.postAuf) points.push(`Ends with the top layer turned: finish with ${check.postAuf}.`);
    const diff = pct(mine.cost, reference.cost);
    verdict = diff <= -7 ? "faster" : diff >= 7 ? "slower" : "similar";
    points.push(`Estimated execution cost ${mine.cost} vs ${reference.cost} (${diff === 0 ? "same" : `${diff > 0 ? "+" : ""}${diff}%`}).`);
  }
  return { check, mine, reference, verdict, points, sameAs };
}

/** Moves of an algorithm that count towards TPS (STM). */
export const moveCount = (alg: string) => metrics(alg).stm;

