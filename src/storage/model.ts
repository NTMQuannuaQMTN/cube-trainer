import type { StickerColor } from "../cube/colors";
import type { BoundaryId, Markers, Skips, VideoMeta } from "../review/markers";
import type { CaseLabel } from "../training/cases";

export interface SolveReview {
  id: string;
  createdAt: number;
  updatedAt: number;
  /** Metadata of the local video file. null for demo samples (no footage). */
  video: VideoMeta | null;
  markers: Markers;
  /** Marks filled in from motion suggestions that the user hasn't kept or changed yet. Absent = none. */
  autoMarks?: BoundaryId[];
  skips: Skips;
  /** Manually identified OLL case of the solve (case ids look like "OLL-27"). */
  oll: CaseLabel;
  /** Manually identified PLL case of the solve (case ids look like "PLL-Jb"). */
  pll: CaseLabel;
  /** Scramble typed in by the user, in normal form ("R U2 F'"). Absent = not entered. */
  scramble?: string;
  /**
   * The solve's moves as the user typed or pasted them (notation, optional
   * @times, // comments), kept verbatim so an unfinished entry isn't lost.
   * Absent = not entered.
   */
  solution?: string;
  /** Set when the user confirms the breakdown and labels. */
  confirmedAt: number | null;
  /** True only for records created by "Try demo data". */
  sample: boolean;
}

export type SessionOrigin =
  | { kind: "manual" }
  | { kind: "recommendation"; ruleId: string; reviewId: string | null };

export type TrainMode = "timed" | "recognition";

export interface PracticeSession {
  id: string;
  startedAt: number;
  origin: SessionOrigin;
  /** Cases selected when the session started. */
  caseIds: string[];
  mode: TrainMode;
}

export type AttemptStatus = "success" | "mistake";

/** One timed execution attempt in the trainer. */
export interface Attempt {
  id: string;
  sessionId: string;
  caseId: string;
  /** Groups attempts done with the same algorithm (canonical moves, AUFs stripped). */
  algorithmId: string;
  /** The algorithm the user was practising, as shown. */
  alg: string;
  /** Moves in that algorithm (slice turn metric), used for TPS. */
  moves: number;
  /** The setup that was shown, if any. */
  setup: string | null;
  durationMs: number;
  status: AttemptStatus;
  /** Wall-clock time the attempt was recorded (for history display only). */
  timestamp: number;
  /** How the cube was held (colour neutrality). Absent on older records, which were all yellow top, green front. */
  top?: StickerColor;
  front?: StickerColor;
}

/** One answer in the recognition drill. */
export interface RecognitionAttempt {
  id: string;
  sessionId: string;
  caseId: string;
  answerId: string;
  correct: boolean;
  durationMs: number;
  timestamp: number;
  /** Colours the case was shown in. Absent on older records, which were all yellow top, green front. */
  top?: StickerColor;
  front?: StickerColor;
}

export type LearningStatus = "unlearned" | "learning" | "finished";

export interface AlgChoice {
  alg: string;
  source: "main" | "alternative" | "custom";
  updatedAt: number;
}

export interface AppData {
  version: 2;
  reviews: SolveReview[];
  sessions: PracticeSession[];
  attempts: Attempt[];
  recognition: RecognitionAttempt[];
  /** Algorithm the user chose to practise, per case. Absent = main algorithm. */
  algChoices: Record<string, AlgChoice>;
  /** Algorithms the user entered themselves, per case (checked before saving). */
  customAlgs: Record<string, string[]>;
  /** Learning status per case. Absent = unlearned. */
  statuses: Record<string, LearningStatus>;
  activeReviewId: string | null;
  activeSessionId: string | null;
}

export const CURRENT_VERSION = 2 as const;

export function emptyData(): AppData {
  return {
    version: CURRENT_VERSION,
    reviews: [],
    sessions: [],
    attempts: [],
    recognition: [],
    algChoices: {},
    customAlgs: {},
    statuses: {},
    activeReviewId: null,
    activeSessionId: null,
  };
}

export function newId(prefix: string): string {
  const rnd =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now().toString(36)}-${rnd}`;
}
