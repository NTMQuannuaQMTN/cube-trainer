import { invertAlg } from "../cube/cube";
import {
  f2lSolved,
  fromAlg,
  llOriented,
  normalizeRotation,
  ollKey,
  ollOrbitSize,
  pllKey,
  pllOrbitSize,
  type State,
} from "../cube/facelets";
import { GROUPS, OLL_DEFS, PLL_DEFS, type CaseDef, type CaseGroupDef, type CaseSet } from "./caseData";

export type { CaseSet, CaseGroupDef } from "./caseData";
export { GROUPS } from "./caseData";

export interface TrainingCase {
  /** Stable id stored with records, e.g. "PLL-Jb", "OLL-27". */
  id: string;
  set: CaseSet;
  /** "Jb" or "27". */
  key: string;
  /** "Jb perm" or "OLL 27". */
  name: string;
  /** Compact label for chips: "Jb" or "27". */
  short: string;
  nickname: string | null;
  group: string;
  /** Main algorithm first, then alternatives. */
  algs: readonly string[];
  /** The state the main algorithm solves (centres home). Used for diagrams and checks. */
  state: State;
  /** Class key, equal for every state that is this case (any angle, any pre/post adjustment). */
  classKey: string;
  /** Chance of the case in a random solve, as a fraction (from the case's symmetry). */
  probability: number;
  /** Probability printed as 1/n. */
  probabilityLabel: string;
}

function build(def: CaseDef): TrainingCase {
  const state = normalizeRotation(fromAlg(invertAlg(def.algs[0]!)));
  if (!state || !f2lSolved(state)) throw new Error(`Case ${def.set} ${def.key}: main algorithm does not keep F2L`);
  const isPll = def.set === "PLL";
  const total = isPll ? 288 : 216;
  const orbit = isPll ? pllOrbitSize(state) : ollOrbitSize(state);
  return {
    id: `${def.set}-${def.key}`,
    set: def.set,
    key: def.key,
    name: isPll ? `${def.key} perm` : `OLL ${def.key}`,
    short: def.key,
    nickname: def.nickname ?? null,
    group: def.group,
    algs: def.algs,
    state,
    classKey: isPll ? pllKey(state) : ollKey(state),
    probability: orbit / total,
    probabilityLabel: `1/${total / orbit}`,
  };
}

export const PLL_CASES: readonly TrainingCase[] = PLL_DEFS.map(build);
export const OLL_CASES: readonly TrainingCase[] = [...OLL_DEFS].sort((a, b) => Number(a.key) - Number(b.key)).map(build);
export const ALL_CASES: readonly TrainingCase[] = [...PLL_CASES, ...OLL_CASES];

const BY_ID = new Map(ALL_CASES.map((c) => [c.id, c]));
const PLL_BY_KEY = new Map(PLL_CASES.map((c) => [c.classKey, c]));
const OLL_BY_KEY = new Map(OLL_CASES.map((c) => [c.classKey, c]));

export const getCase = (id: string): TrainingCase | undefined => BY_ID.get(id);
export const casesOf = (set: CaseSet): readonly TrainingCase[] => (set === "PLL" ? PLL_CASES : OLL_CASES);
export const groupsOf = (set: CaseSet): readonly CaseGroupDef[] => GROUPS.filter((g) => g.set === set);
export const getGroup = (id: string): CaseGroupDef | undefined => GROUPS.find((g) => g.id === id);

/** Cases of a set in display order: by group, then as listed. */
export function casesByGroup(set: CaseSet): { group: CaseGroupDef; cases: TrainingCase[] }[] {
  const defs = set === "PLL" ? PLL_DEFS : OLL_DEFS;
  return groupsOf(set).map((group) => ({
    group,
    cases: defs.filter((d) => d.group === group.id).map((d) => BY_ID.get(`${d.set}-${d.key}`)!),
  }));
}

export const SOLVED_OLL_KEY = ollKey(fromAlg(""));
export const SOLVED_PLL_KEY = pllKey(fromAlg(""));

export type LastLayerReading =
  | { kind: "f2l-broken" }
  | { kind: "solved" }
  | { kind: "pll"; case: TrainingCase }
  | { kind: "oll"; case: TrainingCase };

/** What last-layer situation a state is in (any angle). Centres must be home. */
export function readLastLayer(state: State): LastLayerReading {
  if (!f2lSolved(state)) return { kind: "f2l-broken" };
  if (llOriented(state)) {
    const k = pllKey(state);
    if (k === SOLVED_PLL_KEY) return { kind: "solved" };
    return { kind: "pll", case: PLL_BY_KEY.get(k)! };
  }
  return { kind: "oll", case: OLL_BY_KEY.get(ollKey(state))! };
}

/** Does this state present the given case (any angle; for OLL, any permutation)? */
export function stateIsCase(state: State, c: TrainingCase): boolean {
  if (!f2lSolved(state)) return false;
  if (c.set === "PLL") return llOriented(state) && pllKey(state) === c.classKey;
  return !llOriented(state) && ollKey(state) === c.classKey;
}

/* ---------- Manual labels for reviewed solves ---------- */

export type CaseLabel = { kind: "unknown" } | { kind: "skip" } | { kind: "case"; id: string };

export function labelText(label: CaseLabel, set: CaseSet): string {
  if (label.kind === "unknown") return "Unknown";
  if (label.kind === "skip") return `${set} skip`;
  return getCase(label.id)?.name ?? label.id;
}
