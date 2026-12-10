/**
 * Case setups that are NOT the reverse of an algorithm.
 *
 * For each request we build a random cube state that shows the case — a
 * random angle (top-layer turn before and after) and, for OLL, a random
 * permutation of the last layer — and ask a two-phase solver (min2phase, MIT,
 * shipped inside cubing.js) for a solution. The setup is that solution
 * reversed: a scramble-like sequence of face turns, like a real scramble.
 *
 * Every setup is checked with this app's cube engine before it is shown: it
 * must leave F2L solved and present exactly the requested case. If a setup
 * happens to contain the reverse of an algorithm the user may be learning,
 * it is regenerated.
 */
import { formatMoves, invertAlg, parseAlg, type Move } from "../cube/cube";
import { apply, compose, fromAlg, normalizeRotation, toFaceletString, type State } from "../cube/facelets";
import { algorithmKey } from "./algorithms";
import { PLL_CASES, stateIsCase, type TrainingCase } from "./cases";

export type Solver = (facelets: string) => Promise<string>;
export type Rng = () => number;

export interface GeneratedSetup {
  caseId: string;
  moves: string;
  /** "solver": the solver's answer reversed. "prefixed": random opening turns + solver (used if the plain answer revealed an algorithm). */
  method: "solver" | "prefixed";
}

const AUFS = ["", "U", "U2", "U'"];
const pick = <T>(xs: readonly T[], rng: Rng): T => xs[Math.floor(rng() * xs.length)]!;

/** A random state that presents case `c`. */
export function randomCaseState(c: TrainingCase, rng: Rng): State {
  let s = apply(c.state, pick(AUFS, rng)); // top layer turned before solving
  // Relabel what "solved" means for the top layer: a final adjustment (PLL) or a random permutation (OLL).
  const prefix =
    c.set === "OLL"
      ? apply(rng() < 1 / 22 ? fromAlg("") : pick(PLL_CASES, rng).state, pick(AUFS, rng))
      : fromAlg(pick(AUFS, rng));
  s = compose(prefix, s);
  return s;
}

/** Merge neighbouring turns of the same face (e.g. "R R2" → "R'"). */
export function simplify(moves: readonly Move[]): Move[] {
  const out: Move[] = [];
  for (const m of moves) {
    const last = out[out.length - 1];
    if (last && last.base === m.base) {
      const amount = (last.amount + m.amount) % 4;
      out.pop();
      if (amount) out.push({ base: m.base, amount: amount as 1 | 2 | 3 });
    } else out.push(m);
  }
  return out;
}

/** True if the setup is, or contains, the reverse of any of the algorithms (ignoring AUFs and spelling). */
export function revealsAlgorithm(setup: string, algs: readonly string[]): boolean {
  const core = ` ${algorithmKey(setup)} `;
  return algs.some((a) => {
    const rev = algorithmKey(invertAlg(a));
    return rev.length > 0 && core.includes(` ${rev} `);
  });
}

export function verifySetup(c: TrainingCase, setup: string): boolean {
  const s = normalizeRotation(fromAlg(setup));
  return s !== null && stateIsCase(s, c);
}

const PREFIX_FACES = ["R", "L", "F", "B", "D"];

function randomPrefix(rng: Rng): string {
  const moves: string[] = [];
  let last = "";
  while (moves.length < 3) {
    const f = pick(PREFIX_FACES, rng);
    if (f === last) continue;
    last = f;
    moves.push(f + pick(["", "'", "2"], rng));
  }
  return moves.join(" ");
}

export async function generateSetup(
  c: TrainingCase,
  solve: Solver,
  rng: Rng,
  avoid: readonly string[],
): Promise<GeneratedSetup> {
  const tryOne = async (prefix: string): Promise<string> => {
    const target = randomCaseState(c, rng);
    // Solve the state that remains after the prefix: prefix⁻¹ then target.
    const remaining = prefix ? compose(fromAlg(invertAlg(prefix)), target) : target;
    const solution = await solve(toFaceletString(remaining));
    const moves = simplify(parseAlg(`${prefix} ${invertAlg(solution.trim() || "")}`));
    const setup = formatMoves(moves);
    if (!verifySetup(c, setup)) throw new Error(`Generated setup failed verification for ${c.name}`);
    return setup;
  };
  for (let i = 0; i < 6; i++) {
    const setup = await tryOne("");
    if (setup && !revealsAlgorithm(setup, avoid)) return { caseId: c.id, moves: setup, method: "solver" };
  }
  for (let i = 0; i < 6; i++) {
    const setup = await tryOne(randomPrefix(rng));
    if (!revealsAlgorithm(setup, avoid)) return { caseId: c.id, moves: setup, method: "prefixed" };
  }
  throw new Error(`Couldn't make a setup for ${c.name} that doesn't reveal an algorithm`);
}
