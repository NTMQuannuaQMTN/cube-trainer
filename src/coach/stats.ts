import type { Attempt } from "../storage/model";

export function median(xs: readonly number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

export interface CaseStats {
  caseId: string;
  algorithmId: string;
  total: number;
  successes: number;
  mistakes: number;
  /** Statistics over successful attempts only (comparable: same case + same algorithm). */
  bestMs: number | null;
  medianMs: number | null;
  slowestMs: number | null;
  /** Mean of the last 5 successful attempts, only when there are at least 5. */
  meanOfLast5Ms: number | null;
}

/** Group attempts by case + algorithm so only comparable attempts are summarised together. */
export function caseStats(attempts: readonly Attempt[]): CaseStats[] {
  const groups = new Map<string, Attempt[]>();
  for (const a of attempts) {
    const k = `${a.caseId}\u0000${a.algorithmId}`;
    groups.set(k, [...(groups.get(k) ?? []), a]);
  }
  return [...groups.values()].map((list) => {
    const sorted = [...list].sort((a, b) => a.timestamp - b.timestamp);
    const ok = sorted.filter((a) => a.status === "success").map((a) => a.durationMs);
    const last5 = ok.slice(-5);
    return {
      caseId: sorted[0]!.caseId,
      algorithmId: sorted[0]!.algorithmId,
      total: sorted.length,
      successes: ok.length,
      mistakes: sorted.length - ok.length,
      bestMs: ok.length ? Math.min(...ok) : null,
      medianMs: median(ok),
      slowestMs: ok.length ? Math.max(...ok) : null,
      meanOfLast5Ms: last5.length === 5 ? last5.reduce((s, x) => s + x, 0) / 5 : null,
    };
  });
}

export const fmtMs = (ms: number) => `${(ms / 1000).toFixed(2)} s`;
