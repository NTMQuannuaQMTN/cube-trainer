import { isStickerColor, isValidOrientation, type StickerColor } from "../cube/colors";
import { isStoredScramble } from "../review/scramble";
import { isStoredSolution } from "../review/solveState";
import { BOUNDARY_ORDER, type BoundaryId, type Markers } from "../review/markers";
import { algorithmKey, moveCount } from "../training/algorithms";
import { getCase, type CaseLabel, type CaseSet } from "../training/cases";
import {
  CURRENT_VERSION,
  emptyData,
  type AlgChoice,
  type AppData,
  type Attempt,
  type LearningStatus,
  type PracticeSession,
  type RecognitionAttempt,
  type SolveReview,
} from "./model";

/**
 * Versioned browser storage. User records and demo records live under
 * separate keys and are never mixed. Videos are never stored — only
 * annotation data and file metadata.
 */
export const STORAGE_PREFIX = "cubeTrainerPrototype";
export const USER_KEY = `${STORAGE_PREFIX}:user`;
export const DEMO_KEY = `${STORAGE_PREFIX}:demo`;
export const MODE_KEY = `${STORAGE_PREFIX}:mode`;

export type DataSet = "user" | "demo";
export const keyFor = (set: DataSet) => (set === "user" ? USER_KEY : DEMO_KEY);

/** Subset of the Web Storage API, injectable for tests. */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export type LoadStatus =
  | { kind: "empty" }
  | { kind: "ok" }
  | { kind: "repaired"; dropped: number }
  | { kind: "migrated"; from: number }
  | { kind: "corrupt"; backupKey: string | null }
  | { kind: "newer-version"; version: number }
  | { kind: "unavailable" };

export interface LoadResult {
  data: AppData;
  status: LoadStatus;
  /** False when saving would overwrite data we could not understand. */
  writable: boolean;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function parseMarkers(v: unknown): Markers | null {
  if (!isObj(v)) return null;
  const out: Markers = {};
  for (const [k, val] of Object.entries(v)) {
    if (!BOUNDARY_ORDER.includes(k as BoundaryId)) return null;
    if (val === undefined || val === null) continue;
    if (!isNum(val) || val < 0) return null;
    out[k as BoundaryId] = val;
  }
  return out;
}

function parseLabel(v: unknown, set: CaseSet): CaseLabel | null {
  if (!isObj(v)) return null;
  if (v.kind === "unknown" || v.kind === "skip") return { kind: v.kind };
  if (v.kind === "case" && typeof v.id === "string" && getCase(v.id)?.set === set) return { kind: "case", id: v.id };
  return null;
}

function autoMarksOf(v: unknown, markers: Markers): { autoMarks?: BoundaryId[] } {
  if (!Array.isArray(v)) return {};
  const ids = BOUNDARY_ORDER.filter((b) => v.includes(b) && markers[b] !== undefined);
  return ids.length ? { autoMarks: ids } : {};
}

function parseReview(v: unknown): SolveReview | null {
  if (!isObj(v) || !isStr(v.id) || !isNum(v.createdAt) || !isNum(v.updatedAt)) return null;
  let video: SolveReview["video"] = null;
  if (v.video !== null) {
    const m = v.video;
    if (!isObj(m) || typeof m.name !== "string" || !isNum(m.size) || !isNum(m.lastModified) || typeof m.type !== "string") return null;
    if (m.durationSec !== null && !(isNum(m.durationSec) && m.durationSec > 0)) return null;
    video = { name: m.name, size: m.size, lastModified: m.lastModified, type: m.type, durationSec: (m.durationSec as number | null) ?? null };
  }
  const markers = parseMarkers(v.markers);
  const pll = parseLabel(v.pll, "PLL");
  const oll = parseLabel(v.oll, "OLL");
  const skips = v.skips;
  if (!markers || !pll || !oll || !isObj(skips) || typeof skips.oll !== "boolean" || typeof skips.pll !== "boolean") return null;
  if (v.confirmedAt !== null && !isNum(v.confirmedAt)) return null;
  return {
    id: v.id,
    createdAt: v.createdAt,
    updatedAt: v.updatedAt,
    video,
    markers,
    skips: { oll: skips.oll, pll: skips.pll },
    oll,
    pll,
    confirmedAt: (v.confirmedAt as number | null) ?? null,
    sample: v.sample === true,
    // An unreadable scramble is dropped on its own; the review's marks are kept.
    ...(isStoredScramble(v.scramble) ? { scramble: v.scramble } : {}),
    // The typed solution is kept as text even if it doesn't parse yet (it may be a draft).
    ...(isStoredSolution(v.solution) ? { solution: v.solution } : {}),
    // Suggested-mark flags only make sense for marks that exist; anything else is ignored.
    ...autoMarksOf(v.autoMarks, markers),
  };
}

function parseSession(v: unknown): PracticeSession | null {
  if (!isObj(v) || !isStr(v.id) || !isNum(v.startedAt) || !isObj(v.origin) || !Array.isArray(v.caseIds)) return null;
  const o = v.origin;
  let origin: PracticeSession["origin"];
  if (o.kind === "manual") origin = { kind: "manual" };
  else if (o.kind === "recommendation" && isStr(o.ruleId) && (o.reviewId === null || isStr(o.reviewId)))
    origin = { kind: "recommendation", ruleId: o.ruleId, reviewId: (o.reviewId as string | null) ?? null };
  else return null;
  if (!v.caseIds.every(isStr)) return null;
  if (v.mode !== "timed" && v.mode !== "recognition") return null;
  return { id: v.id, startedAt: v.startedAt, origin, caseIds: v.caseIds as string[], mode: v.mode };
}

/**
 * Optional orientation fields. Missing → {} (older records: yellow top, green
 * front). Present but invalid → null, so the record is dropped and counted.
 */
function parseOrientation(v: Record<string, unknown>): { top?: StickerColor; front?: StickerColor } | null {
  if (v.top === undefined && v.front === undefined) return {};
  if (!isStickerColor(v.top) || !isStickerColor(v.front) || !isValidOrientation({ top: v.top, front: v.front })) return null;
  return { top: v.top, front: v.front };
}

function parseAttempt(v: unknown): Attempt | null {
  if (!isObj(v) || !isStr(v.id) || !isStr(v.sessionId) || !isStr(v.caseId) || !isStr(v.algorithmId) || !isStr(v.alg)) return null;
  if (!getCase(v.caseId)) return null;
  if (!isNum(v.durationMs) || v.durationMs < 0 || !isNum(v.timestamp) || !isNum(v.moves) || v.moves < 0) return null;
  if (v.status !== "success" && v.status !== "mistake") return null;
  if (v.setup !== null && typeof v.setup !== "string") return null;
  const view = parseOrientation(v);
  if (!view) return null;
  return {
    id: v.id,
    sessionId: v.sessionId,
    caseId: v.caseId,
    algorithmId: v.algorithmId,
    alg: v.alg,
    moves: v.moves,
    setup: (v.setup as string | null) ?? null,
    durationMs: v.durationMs,
    status: v.status,
    timestamp: v.timestamp,
    ...view,
  };
}

function parseRecognition(v: unknown): RecognitionAttempt | null {
  if (!isObj(v) || !isStr(v.id) || !isStr(v.sessionId) || !isStr(v.caseId) || !isStr(v.answerId)) return null;
  if (!getCase(v.caseId) || typeof v.correct !== "boolean") return null;
  if (!isNum(v.durationMs) || v.durationMs < 0 || !isNum(v.timestamp)) return null;
  const view = parseOrientation(v);
  if (!view) return null;
  return { id: v.id, sessionId: v.sessionId, caseId: v.caseId, answerId: v.answerId, correct: v.correct, durationMs: v.durationMs, timestamp: v.timestamp, ...view };
}

/** Parse a per-case record map, dropping entries for unknown cases or with bad values. */
function parseCaseMap<T>(v: unknown, parse: (x: unknown) => T | null): { map: Record<string, T>; dropped: number } {
  if (!isObj(v)) return { map: {}, dropped: v === undefined ? 0 : 1 };
  const map: Record<string, T> = {};
  let dropped = 0;
  for (const [k, x] of Object.entries(v)) {
    const p = getCase(k) ? parse(x) : null;
    if (p === null) dropped++;
    else map[k] = p;
  }
  return { map, dropped };
}

const parseChoice = (x: unknown): AlgChoice | null =>
  isObj(x) && isStr(x.alg) && (x.source === "main" || x.source === "alternative" || x.source === "custom") && isNum(x.updatedAt)
    ? { alg: x.alg, source: x.source, updatedAt: x.updatedAt }
    : null;
const parseCustom = (x: unknown): string[] | null => (Array.isArray(x) && x.every(isStr) ? (x as string[]) : null);
const parseStatus = (x: unknown): LearningStatus | null =>
  x === "unlearned" || x === "learning" || x === "finished" ? x : null;

function parseList<T>(v: unknown, parse: (x: unknown) => T | null): { items: T[]; dropped: number } {
  if (!Array.isArray(v)) return { items: [], dropped: v === undefined ? 0 : 1 };
  const items: T[] = [];
  let dropped = 0;
  for (const x of v) {
    const p = parse(x);
    if (p) items.push(p);
    else dropped++;
  }
  return { items, dropped };
}

/** Algorithms used by the v1 trainer (six PLL cases), keyed by their v1 algorithm id. */
const V1_ALGS: Record<string, string> = {
  "pll-t-1": "R U R' U' R' F R2 U' R' U' R U R' F'",
  "pll-jb-1": "R U R' F' R U R' U' R' F R2 U' R' U'",
  "pll-ua-1": "R U' R U R U R U' R' U' R2",
  "pll-ub-1": "R2 U R U R' U' R' U' R' U R'",
  "pll-h-1": "M2 U M2 U2 M2 U M2",
  "pll-z-1": "M' U M2 U M2 U M' U2 M2 U'",
};
const V1_CASE_ALG: Record<string, string> = { T: "pll-t-1", Jb: "pll-jb-1", Ua: "pll-ua-1", Ub: "pll-ub-1", H: "pll-h-1", Z: "pll-z-1" };

/**
 * Migrations from older payload versions to CURRENT_VERSION. Each takes the
 * raw object of version n and returns version n + 1. Entries it can't make
 * sense of are passed through unchanged and later dropped (and counted) by
 * the parsers, so nothing breaks loading.
 */
export const MIGRATIONS: Record<number, (old: Record<string, unknown>) => Record<string, unknown>> = {
  1: (old) => {
    const arr = (v: unknown) => (Array.isArray(v) ? v : []);
    const reviews = arr(old.reviews).map((r) => {
      if (!isObj(r)) return r;
      const pll = isObj(r.pll) && r.pll.kind === "case" && typeof r.pll.name === "string" ? { kind: "case", id: `PLL-${r.pll.name}` } : r.pll;
      return { ...r, pll, oll: { kind: "unknown" } };
    });
    const sessions = arr(old.sessions).map((s) =>
      isObj(s) ? { ...s, caseIds: arr(s.caseIds).map((id) => `PLL-${String(id)}`), mode: "timed" } : s,
    );
    const attempts = arr(old.attempts).map((a) => {
      if (!isObj(a) || typeof a.caseId !== "string") return a;
      const alg = V1_ALGS[String(a.algorithmId)] ?? V1_ALGS[V1_CASE_ALG[a.caseId] ?? ""];
      if (!alg) return { ...a, caseId: `PLL-${a.caseId}` }; // unknown algorithm: dropped by the parser
      return { ...a, caseId: `PLL-${a.caseId}`, alg, algorithmId: algorithmKey(alg), moves: moveCount(alg), setup: null };
    });
    return { ...old, version: 2, reviews, sessions, attempts, recognition: [], algChoices: {}, customAlgs: {}, statuses: {} };
  },
};

export function parseData(raw: string): LoadResult {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { data: emptyData(), status: { kind: "corrupt", backupKey: null }, writable: true };
  }
  if (!isObj(json) || !isNum(json.version) || !Number.isInteger(json.version)) {
    return { data: emptyData(), status: { kind: "corrupt", backupKey: null }, writable: true };
  }
  let obj: Record<string, unknown> = json;
  if (json.version > CURRENT_VERSION) {
    return { data: emptyData(), status: { kind: "newer-version", version: json.version }, writable: false };
  }
  const fromVersion = json.version;
  for (let v = json.version; v < CURRENT_VERSION; v++) {
    const migrate = MIGRATIONS[v];
    if (!migrate) return { data: emptyData(), status: { kind: "corrupt", backupKey: null }, writable: true };
    obj = migrate(obj);
  }
  const reviews = parseList(obj.reviews, parseReview);
  const sessions = parseList(obj.sessions, parseSession);
  const attempts = parseList(obj.attempts, parseAttempt);
  const recognition = parseList(obj.recognition, parseRecognition);
  const algChoices = parseCaseMap(obj.algChoices, parseChoice);
  const customAlgs = parseCaseMap(obj.customAlgs, parseCustom);
  const statuses = parseCaseMap(obj.statuses, parseStatus);
  // Attempts must belong to a known session.
  const sessionIds = new Set(sessions.items.map((s) => s.id));
  const orphanAttempts =
    attempts.items.filter((a) => !sessionIds.has(a.sessionId)).length + recognition.items.filter((a) => !sessionIds.has(a.sessionId)).length;
  const data: AppData = {
    version: CURRENT_VERSION,
    reviews: reviews.items,
    sessions: sessions.items,
    attempts: attempts.items.filter((a) => sessionIds.has(a.sessionId)),
    recognition: recognition.items.filter((a) => sessionIds.has(a.sessionId)),
    algChoices: algChoices.map,
    customAlgs: customAlgs.map,
    statuses: statuses.map,
    activeReviewId:
      typeof obj.activeReviewId === "string" && reviews.items.some((r) => r.id === obj.activeReviewId) ? obj.activeReviewId : null,
    activeSessionId:
      typeof obj.activeSessionId === "string" && sessionIds.has(obj.activeSessionId) ? obj.activeSessionId : null,
  };
  const dropped =
    reviews.dropped + sessions.dropped + attempts.dropped + recognition.dropped + algChoices.dropped + customAlgs.dropped + statuses.dropped + orphanAttempts;
  if (dropped) return { data, status: { kind: "repaired", dropped }, writable: true };
  if (fromVersion < CURRENT_VERSION) return { data, status: { kind: "migrated", from: fromVersion }, writable: true };
  return { data, status: { kind: "ok" }, writable: true };
}

export function loadData(store: KeyValueStore | null, set: DataSet, now = Date.now()): LoadResult {
  if (!store) return { data: emptyData(), status: { kind: "unavailable" }, writable: false };
  const key = keyFor(set);
  let raw: string | null;
  try {
    raw = store.getItem(key);
  } catch {
    return { data: emptyData(), status: { kind: "unavailable" }, writable: false };
  }
  if (raw === null) return { data: emptyData(), status: { kind: "empty" }, writable: true };
  const result = parseData(raw);
  if (result.status.kind === "migrated") {
    // Keep the pre-upgrade payload so an upgrade can never lose data.
    try {
      store.setItem(`${key}:v${result.status.from}-backup-${now}`, raw);
    } catch {
      return { ...result, writable: false };
    }
  }
  if (result.status.kind === "corrupt") {
    // Keep the unreadable payload so nothing is silently destroyed.
    const backupKey = `${key}:unreadable-${now}`;
    try {
      store.setItem(backupKey, raw);
      return { ...result, status: { kind: "corrupt", backupKey } };
    } catch {
      return { ...result, status: { kind: "corrupt", backupKey: null }, writable: false };
    }
  }
  return result;
}

export function saveData(store: KeyValueStore | null, set: DataSet, data: AppData): { ok: true } | { ok: false; error: string } {
  if (!store) return { ok: false, error: "Browser storage is unavailable." };
  try {
    store.setItem(keyFor(set), JSON.stringify(data));
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not save." };
  }
}

/** Remove every key this prototype owns (user data, demo data, mode, backups). */
export function resetAll(store: KeyValueStore & { length?: number; key?(i: number): string | null }): void {
  const keys: string[] = [];
  if (typeof store.length === "number" && store.key) {
    for (let i = 0; i < store.length; i++) {
      const k = store.key(i);
      if (k && k.startsWith(`${STORAGE_PREFIX}:`)) keys.push(k);
    }
  } else {
    keys.push(USER_KEY, DEMO_KEY, MODE_KEY);
  }
  for (const k of keys) store.removeItem(k);
}

export function getBrowserStore(): (KeyValueStore & { length: number; key(i: number): string | null }) | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    const probe = `${STORAGE_PREFIX}:probe`;
    window.localStorage.setItem(probe, "1");
    window.localStorage.removeItem(probe);
    return window.localStorage;
  } catch {
    return null;
  }
}
