import type { Markers, Skips, VideoMeta } from "../review/markers";
import type { PllLabel } from "../training/pll";

export interface SolveReview {
  id: string;
  createdAt: number;
  updatedAt: number;
  /** Metadata of the local video file. null for demo samples (no footage). */
  video: VideoMeta | null;
  markers: Markers;
  skips: Skips;
  pll: PllLabel;
  /** Set when the user confirms the breakdown and PLL label. */
  confirmedAt: number | null;
  /** True only for records created by "Try demo data". */
  sample: boolean;
}

export type SessionOrigin =
  | { kind: "manual" }
  | { kind: "recommendation"; ruleId: string; reviewId: string | null };

export interface PracticeSession {
  id: string;
  startedAt: number;
  origin: SessionOrigin;
  /** Cases selected when the session started. */
  caseIds: string[];
}

export type AttemptStatus = "success" | "mistake";

export interface Attempt {
  id: string;
  sessionId: string;
  caseId: string;
  algorithmId: string;
  durationMs: number;
  status: AttemptStatus;
  /** Wall-clock time the attempt was recorded (for history display only). */
  timestamp: number;
}

export interface AppData {
  version: 1;
  reviews: SolveReview[];
  sessions: PracticeSession[];
  attempts: Attempt[];
  activeReviewId: string | null;
  activeSessionId: string | null;
}

export const CURRENT_VERSION = 1 as const;

export function emptyData(): AppData {
  return { version: CURRENT_VERSION, reviews: [], sessions: [], attempts: [], activeReviewId: null, activeSessionId: null };
}

export function newId(prefix: string): string {
  const rnd =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now().toString(36)}-${rnd}`;
}
