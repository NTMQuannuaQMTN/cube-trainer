import type { AppData } from "../storage/model";
import type { TrainingCase } from "../training/cases";

/** The algorithm the user practises for a case: their choice, or the main algorithm. */
export function chosenAlg(data: Pick<AppData, "algChoices">, c: TrainingCase): { alg: string; source: "main" | "alternative" | "custom" } {
  const choice = data.algChoices[c.id];
  return choice ? { alg: choice.alg, source: choice.source } : { alg: c.algs[0]!, source: "main" };
}

/** Every algorithm the user might be learning for a case (setups must not reveal any of them). */
export function knownAlgs(data: Pick<AppData, "algChoices" | "customAlgs">, c: TrainingCase): string[] {
  return [...new Set([...c.algs, ...(data.customAlgs[c.id] ?? []), chosenAlg(data, c).alg])];
}

export const statusOf = (data: Pick<AppData, "statuses">, caseId: string) => data.statuses[caseId] ?? "unlearned";
