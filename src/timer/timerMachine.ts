/**
 * Pure state machine for the practice timer. Times come from the caller and
 * must be monotonic (performance.now() / event.timeStamp). The recorded
 * duration is stop − start of the input events, never derived from how often
 * the display refreshes.
 *
 *   idle ──press──▶ holding ──(held ≥ HOLD_MS)──▶ ready ──release──▶ running
 *     ▲               │release (too early)                              │press
 *     │               ▼                                                 ▼
 *     └───────────── idle                     stopped (awaiting verdict; the
 *                                             stop-key release is swallowed)
 *   running ──interrupt (blur, hidden tab, pointer cancel)──▶ interrupted (not saved)
 */

export const HOLD_MS = 300;

export type TimerState =
  | { phase: "idle"; notice: TimerNotice | null }
  | { phase: "holding"; pressedAt: number }
  | { phase: "ready"; pressedAt: number }
  | { phase: "running"; startedAt: number }
  | { phase: "stopped"; durationMs: number; keyStillDown: boolean }
  | { phase: "interrupted"; elapsedMs: number; reason: InterruptReason };

export type TimerNotice = "released-too-early" | "discarded" | "interruption-reset";
export type InterruptReason = "focus-lost" | "page-hidden" | "touch-cancelled";

export type TimerEvent =
  | { type: "press"; t: number; repeat?: boolean }
  | { type: "release"; t: number }
  | { type: "tick"; t: number }
  | { type: "interrupt"; t: number; reason: InterruptReason }
  /** The pending result was recorded (with a verdict) by the caller. */
  | { type: "resolved" }
  /** Explicit discard/reset: throw away whatever is in progress. */
  | { type: "discard" };

export const initialTimerState: TimerState = { phase: "idle", notice: null };

export function timerReducer(state: TimerState, event: TimerEvent): TimerState {
  switch (event.type) {
    case "press": {
      if (event.repeat) return state; // auto-repeat never changes state
      switch (state.phase) {
        case "idle":
        case "interrupted":
          return { phase: "holding", pressedAt: event.t };
        case "running":
          return { phase: "stopped", durationMs: Math.max(0, event.t - state.startedAt), keyStillDown: true };
        default:
          // holding/ready: already pressed. stopped: a verdict is required first.
          return state;
      }
    }
    case "tick":
      if (state.phase === "holding" && event.t - state.pressedAt >= HOLD_MS) {
        return { phase: "ready", pressedAt: state.pressedAt };
      }
      return state;
    case "release":
      switch (state.phase) {
        case "holding":
          // Promote if the hold was long enough but no tick arrived in time.
          if (event.t - state.pressedAt >= HOLD_MS) return { phase: "running", startedAt: event.t };
          return { phase: "idle", notice: "released-too-early" };
        case "ready":
          return { phase: "running", startedAt: event.t };
        case "stopped":
          // The release of the stop key must never start a new attempt.
          return state.keyStillDown ? { ...state, keyStillDown: false } : state;
        default:
          return state;
      }
    case "interrupt":
      switch (state.phase) {
        case "holding":
        case "ready":
          return { phase: "idle", notice: "interruption-reset" };
        case "running":
          return { phase: "interrupted", elapsedMs: Math.max(0, event.t - state.startedAt), reason: event.reason };
        case "stopped":
          // The stop time was already captured; the key-up may never arrive.
          return { ...state, keyStillDown: false };
        default:
          return state;
      }
    case "resolved":
      return state.phase === "stopped" ? { phase: "idle", notice: null } : state;
    case "discard":
      return { phase: "idle", notice: state.phase === "idle" ? state.notice : "discarded" };
  }
}

/** Does this state consume keyboard Space (so the page should not scroll / activate)? */
export function timerWantsSpace(state: TimerState): boolean {
  return state.phase !== "stopped";
}

/**
 * Whether a keyboard event target should keep its native behaviour instead of
 * driving the timer (typing, form controls, buttons, media, links).
 */
export function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!target || typeof (target as Element).closest !== "function") return false;
  const el = target as HTMLElement;
  if (el.isContentEditable) return true;
  return Boolean(
    el.closest(
      'input, textarea, select, button, a[href], video, audio, summary, [contenteditable=""], [contenteditable="true"], [role="button"], [role="slider"], [role="tab"], [role="checkbox"], [role="radio"], dialog',
    ),
  );
}
