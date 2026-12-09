/**
 * Training-case model. Only the "PLL" set is implemented in this prototype;
 * the `set` discriminator and per-set verification hooks exist so another
 * last-layer set (e.g. OLL) could be added later without restructuring.
 */
export type CaseSetId = "PLL";

export interface CaseAlgorithm {
  /** Stable identifier stored with attempts, e.g. "pll-t-1". */
  id: string;
  /** Move sequence in standard notation, including any final AUF. */
  moves: string;
  /** Short, plain-language note about alignment or notation, if needed. */
  note?: string;
}

export interface CaseSetup {
  /** Moves to apply to a solved cube to reach the case. */
  moves: string;
  /** How the setup was produced. Only inverse-of-algorithm is used here. */
  method: "inverse-of-algorithm";
}

/** Expected last-layer permutation used for verification, as cycles of slots. */
export type ExpectedCycles = string[][];

export interface TrainingCase {
  /** Stable identifier, e.g. "T", "Jb". */
  id: string;
  set: CaseSetId;
  name: string;
  /** Our own one-line description of what the case does. */
  summary: string;
  algorithm: CaseAlgorithm;
  setup: CaseSetup;
  /** Independently sourced alternative algorithm(s) used only to cross-check the case state. */
  crossCheckAlgorithms: string[];
  /** What the setup must produce (piece cycles in the last layer, AUF-exact). */
  expectedCycles: ExpectedCycles;
}
