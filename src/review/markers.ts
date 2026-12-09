/**
 * Manual phase boundaries for a reviewed solve video, and the phase
 * breakdown derived from them. All values are seconds of video time and are
 * manual estimates — nothing here is detected automatically.
 */

export type BoundaryId = "start" | "cross" | "pair1" | "pair2" | "pair3" | "f2l" | "oll" | "end";

export interface BoundaryDef {
  id: BoundaryId;
  label: string;
  /** Optional boundaries never block the breakdown. */
  optional: boolean;
}

export const BOUNDARIES: readonly BoundaryDef[] = [
  { id: "start", label: "Solve start", optional: false },
  { id: "cross", label: "Cross complete", optional: false },
  { id: "pair1", label: "F2L pair 1 complete", optional: true },
  { id: "pair2", label: "F2L pair 2 complete", optional: true },
  { id: "pair3", label: "F2L pair 3 complete", optional: true },
  { id: "f2l", label: "F2L pair 4 complete (F2L complete)", optional: false },
  { id: "oll", label: "OLL complete", optional: false },
  { id: "end", label: "Solve complete", optional: false },
];

export const BOUNDARY_ORDER: readonly BoundaryId[] = BOUNDARIES.map((b) => b.id);

export function boundaryLabel(id: BoundaryId): string {
  return BOUNDARIES.find((b) => b.id === id)!.label;
}

export type Markers = Partial<Record<BoundaryId, number>>;

export interface Skips {
  /** OLL skip: "OLL complete" is the same moment as "F2L complete". */
  oll: boolean;
  /** PLL skip: "Solve complete" is the same moment as "OLL complete". */
  pll: boolean;
}

export const NO_SKIPS: Skips = { oll: false, pll: false };

/** Boundaries whose time is derived from an earlier boundary because a stage was skipped. */
export function derivedBoundaries(skips: Skips): Set<BoundaryId> {
  const s = new Set<BoundaryId>();
  if (skips.oll) s.add("oll");
  if (skips.pll) s.add("end");
  return s;
}

/** Times after applying skips (derived boundaries copy the preceding boundary). */
export function effectiveTimes(markers: Markers, skips: Skips): Markers {
  const t: Markers = { ...markers };
  if (skips.oll) {
    if (t.f2l === undefined) delete t.oll;
    else t.oll = t.f2l;
  }
  if (skips.pll) {
    if (t.oll === undefined) delete t.end;
    else t.end = t.oll;
  }
  return t;
}

/** Remove stored markers that a skip makes derived, keeping a useful value if possible. */
export function applySkipChange(markers: Markers, skips: Skips): Markers {
  const m: Markers = { ...markers };
  if (skips.oll) {
    if (m.f2l === undefined && m.oll !== undefined) m.f2l = m.oll;
    delete m.oll;
  }
  if (skips.pll) {
    const ollKey: BoundaryId = skips.oll ? "f2l" : "oll";
    if (m[ollKey] === undefined && m.end !== undefined) m[ollKey] = m.end;
    delete m.end;
  }
  return m;
}

const EPS = 1e-6;

export function formatTime(sec: number): string {
  const sign = sec < 0 ? "-" : "";
  const s = Math.abs(sec);
  const m = Math.floor(s / 60);
  const rest = s - m * 60;
  return `${sign}${m}:${rest.toFixed(2).padStart(5, "0")}`;
}

/** Parse "12.5", "0:12.50" or "1:02.3" into seconds; null if not a time. */
export function parseTimeInput(text: string): number | null {
  const t = text.trim();
  const m = /^(?:(\d+):)?(\d+(?:\.\d*)?)$/.exec(t);
  if (!m) return null;
  const minutes = m[1] ? Number(m[1]) : 0;
  const seconds = Number(m[2]);
  if (m[1] && seconds >= 60) return null;
  return minutes * 60 + seconds;
}

export function formatDuration(sec: number): string {
  return `${sec.toFixed(2)} s`;
}

/**
 * Validate placing boundary `id` at `time`. Returns an error message, or
 * null if the marker is acceptable.
 */
export function validateMarker(
  markers: Markers,
  skips: Skips,
  id: BoundaryId,
  time: number,
  videoDuration: number | null,
): string | null {
  if (derivedBoundaries(skips).has(id)) {
    return `${boundaryLabel(id)} is set automatically because that stage is marked as skipped.`;
  }
  if (!Number.isFinite(time)) return "Enter a valid time.";
  if (time < 0) return "Time cannot be before the start of the video.";
  if (videoDuration !== null && time > videoDuration + EPS) {
    return `Time is past the end of the video (${formatTime(videoDuration)}).`;
  }
  const others = effectiveTimes({ ...markers, [id]: undefined }, skips);
  const idx = BOUNDARY_ORDER.indexOf(id);
  for (let i = idx - 1; i >= 0; i--) {
    const b = BOUNDARY_ORDER[i]!;
    const v = others[b];
    if (v !== undefined && !derivedBoundaries(skips).has(b)) {
      if (time <= v + EPS) return `${boundaryLabel(id)} must come after ${boundaryLabel(b)} (${formatTime(v)}).`;
      break;
    }
  }
  for (let i = idx + 1; i < BOUNDARY_ORDER.length; i++) {
    const b = BOUNDARY_ORDER[i]!;
    const v = others[b];
    if (v !== undefined && !derivedBoundaries(skips).has(b)) {
      if (time >= v - EPS) return `${boundaryLabel(id)} must come before ${boundaryLabel(b)} (${formatTime(v)}).`;
      break;
    }
  }
  return null;
}

/** Validate a whole marker set (e.g. loaded from storage or after the video changes). */
export function validateAll(markers: Markers, skips: Skips, videoDuration: number | null): string[] {
  const errors: string[] = [];
  let kept: Markers = {};
  for (const id of BOUNDARY_ORDER) {
    const v = markers[id];
    if (v === undefined || derivedBoundaries(skips).has(id)) continue;
    const err = validateMarker(kept, skips, id, v, videoDuration);
    if (err) errors.push(err.startsWith(boundaryLabel(id)) ? err : `${boundaryLabel(id)}: ${err}`);
    else kept = { ...kept, [id]: v };
  }
  return errors;
}

export type StageStatus = "measured" | "skipped" | "missing";

export interface StageValue {
  value: number | null;
  status: StageStatus;
  /** Why the value is missing, in plain language. */
  missing?: BoundaryId[];
}

export interface Breakdown {
  cross: StageValue;
  f2l: StageValue;
  pairs: [StageValue, StageValue, StageValue, StageValue];
  oll: StageValue;
  pll: StageValue;
  total: StageValue;
  /** Required boundaries that still need a mark. */
  missingRequired: BoundaryId[];
  complete: boolean;
}

function span(t: Markers, from: BoundaryId, to: BoundaryId): StageValue {
  const a = t[from];
  const b = t[to];
  if (a === undefined || b === undefined) {
    return { value: null, status: "missing", missing: [from, to].filter((x) => t[x] === undefined) };
  }
  return { value: b - a, status: "measured" };
}

export function requiredBoundaries(skips: Skips): BoundaryId[] {
  const derived = derivedBoundaries(skips);
  return BOUNDARIES.filter((b) => !b.optional && !derived.has(b.id)).map((b) => b.id);
}

export function computeBreakdown(markers: Markers, skips: Skips): Breakdown {
  const t = effectiveTimes(markers, skips);
  const pairBounds: [BoundaryId, BoundaryId][] = [
    ["cross", "pair1"],
    ["pair1", "pair2"],
    ["pair2", "pair3"],
    ["pair3", "f2l"],
  ];
  const oll: StageValue = skips.oll
    ? t.f2l === undefined
      ? { value: null, status: "missing", missing: ["f2l"] }
      : { value: 0, status: "skipped" }
    : span(t, "f2l", "oll");
  const pll: StageValue = skips.pll
    ? t.oll === undefined
      ? { value: null, status: "missing", missing: [skips.oll ? "f2l" : "oll"] }
      : { value: 0, status: "skipped" }
    : span(t, "oll", "end");
  const missingRequired = requiredBoundaries(skips).filter((id) => markers[id] === undefined);
  return {
    cross: span(t, "start", "cross"),
    f2l: span(t, "cross", "f2l"),
    pairs: pairBounds.map(([a, b]) => span(t, a, b)) as Breakdown["pairs"],
    oll,
    pll,
    total: span(t, "start", "end"),
    missingRequired,
    complete: missingRequired.length === 0,
  };
}

/** Next boundary to mark after the latest one already marked (skipping derived ones). */
export function nextBoundaryToMark(markers: Markers, skips: Skips, includePairs: boolean): BoundaryId | null {
  const derived = derivedBoundaries(skips);
  let lastIdx = -1;
  BOUNDARY_ORDER.forEach((id, i) => {
    if (markers[id] !== undefined) lastIdx = i;
  });
  for (let i = lastIdx + 1; i < BOUNDARY_ORDER.length; i++) {
    const id = BOUNDARY_ORDER[i]!;
    if (derived.has(id)) continue;
    if (!includePairs && id.startsWith("pair")) continue;
    return id;
  }
  return null;
}

/* ---------------- Video file metadata matching ---------------- */

export interface VideoMeta {
  name: string;
  size: number;
  lastModified: number;
  type: string;
  durationSec: number | null;
}

export type MetaComparison =
  | { verdict: "match"; differences: [] }
  | { verdict: "probable"; differences: string[] }
  | { verdict: "mismatch"; differences: string[] };

/**
 * Compare a saved video's metadata with a newly selected file. Size and
 * duration must match to reattach; a different name or modification time
 * alone (e.g. after copying the file) needs the user's confirmation.
 */
export function compareVideoMeta(saved: VideoMeta, candidate: VideoMeta): MetaComparison {
  const hard: string[] = [];
  const soft: string[] = [];
  if (saved.size !== candidate.size) hard.push(`file size differs (${saved.size} vs ${candidate.size} bytes)`);
  if (saved.durationSec !== null && candidate.durationSec !== null && Math.abs(saved.durationSec - candidate.durationSec) > 0.05) {
    hard.push(`duration differs (${formatTime(saved.durationSec)} vs ${formatTime(candidate.durationSec)})`);
  }
  if (saved.name !== candidate.name) soft.push(`file name differs ("${saved.name}" vs "${candidate.name}")`);
  if (saved.lastModified !== candidate.lastModified) soft.push("modification time differs");
  if (hard.length) return { verdict: "mismatch", differences: [...hard, ...soft] };
  if (soft.length) return { verdict: "probable", differences: soft };
  return { verdict: "match", differences: [] };
}
