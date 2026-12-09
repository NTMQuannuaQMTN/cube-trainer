import { BOUNDARY_ORDER, type BoundaryId, type Markers } from "../review/markers";
import { ALL_PLL_NAMES, type PllLabel } from "../training/pll";
import {
  CURRENT_VERSION,
  emptyData,
  type AppData,
  type Attempt,
  type PracticeSession,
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

function parsePll(v: unknown): PllLabel | null {
  if (!isObj(v)) return null;
  if (v.kind === "unknown" || v.kind === "skip") return { kind: v.kind };
  if (v.kind === "case" && typeof v.name === "string" && ALL_PLL_NAMES.includes(v.name)) return { kind: "case", name: v.name };
  return null;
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
  const pll = parsePll(v.pll);
  const skips = v.skips;
  if (!markers || !pll || !isObj(skips) || typeof skips.oll !== "boolean" || typeof skips.pll !== "boolean") return null;
  if (v.confirmedAt !== null && !isNum(v.confirmedAt)) return null;
  return {
    id: v.id,
    createdAt: v.createdAt,
    updatedAt: v.updatedAt,
    video,
    markers,
    skips: { oll: skips.oll, pll: skips.pll },
    pll,
    confirmedAt: (v.confirmedAt as number | null) ?? null,
    sample: v.sample === true,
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
  return { id: v.id, startedAt: v.startedAt, origin, caseIds: v.caseIds as string[] };
}

function parseAttempt(v: unknown): Attempt | null {
  if (!isObj(v) || !isStr(v.id) || !isStr(v.sessionId) || !isStr(v.caseId) || !isStr(v.algorithmId)) return null;
  if (!isNum(v.durationMs) || v.durationMs < 0 || !isNum(v.timestamp)) return null;
  if (v.status !== "success" && v.status !== "mistake") return null;
  return {
    id: v.id,
    sessionId: v.sessionId,
    caseId: v.caseId,
    algorithmId: v.algorithmId,
    durationMs: v.durationMs,
    status: v.status,
    timestamp: v.timestamp,
  };
}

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

/**
 * Migrations from older payload versions to CURRENT_VERSION. Version 1 is
 * the first release, so this table is empty; it exists so a v2 can add
 * `1: (old) => upgraded` without changing load().
 */
const MIGRATIONS: Record<number, (old: Record<string, unknown>) => Record<string, unknown>> = {};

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
  for (let v = json.version; v < CURRENT_VERSION; v++) {
    const migrate = MIGRATIONS[v];
    if (!migrate) return { data: emptyData(), status: { kind: "corrupt", backupKey: null }, writable: true };
    obj = migrate(obj);
  }
  const reviews = parseList(obj.reviews, parseReview);
  const sessions = parseList(obj.sessions, parseSession);
  const attempts = parseList(obj.attempts, parseAttempt);
  // Attempts must belong to a known session.
  const sessionIds = new Set(sessions.items.map((s) => s.id));
  const orphanAttempts = attempts.items.filter((a) => !sessionIds.has(a.sessionId)).length;
  const data: AppData = {
    version: CURRENT_VERSION,
    reviews: reviews.items,
    sessions: sessions.items,
    attempts: attempts.items.filter((a) => sessionIds.has(a.sessionId)),
    activeReviewId:
      typeof obj.activeReviewId === "string" && reviews.items.some((r) => r.id === obj.activeReviewId) ? obj.activeReviewId : null,
    activeSessionId:
      typeof obj.activeSessionId === "string" && sessionIds.has(obj.activeSessionId) ? obj.activeSessionId : null,
  };
  const dropped = reviews.dropped + sessions.dropped + attempts.dropped + orphanAttempts;
  return { data, status: dropped ? { kind: "repaired", dropped } : { kind: "ok" }, writable: true };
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
