import { isInteractiveTarget, type TimerEvent, type TimerState } from "./timerMachine";

export type VerdictKey = "success" | "mistake" | "discard";

export interface TimerInputOptions {
  win: Window;
  doc: Document;
  dispatch: (e: TimerEvent) => void;
  getState: () => TimerState;
  /** False when the trainer isn't the visible view (or a dialog is open). */
  isEnabled: () => boolean;
  onVerdictKey?: (k: VerdictKey) => void;
}

const isSpace = (e: KeyboardEvent) => e.code === "Space" || e.key === " ";

/**
 * Wire keyboard + window focus events to the timer. Returns an unbind function.
 *
 * - Space drives the timer unless the event target is a form control, button,
 *   link or media element (those keep their native Space behaviour). While the
 *   timer is running, Space always stops it.
 * - Auto-repeat keydowns are passed with repeat=true and ignored by the reducer.
 * - Window blur / hidden tab interrupt the attempt (never silently saved).
 * - With a stopped result pending: 1 = Successful, 2 = Mistake, Esc = discard.
 */
export function bindTimerInput(o: TimerInputOptions): () => void {
  let spaceHandledDown = false;

  const onKeyDown = (e: KeyboardEvent) => {
    if (!o.isEnabled() || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    const state = o.getState();
    if (isSpace(e)) {
      const running = state.phase === "running";
      if (!running && isInteractiveTarget(e.target)) return;
      e.preventDefault(); // no page scroll, no button activation
      spaceHandledDown = true;
      o.dispatch({ type: "press", t: e.timeStamp, repeat: e.repeat });
      return;
    }
    if (isInteractiveTarget(e.target) && !(e.target as HTMLElement).closest?.("button")) return;
    if (state.phase === "stopped" && !e.repeat) {
      if (e.key === "1") {
        e.preventDefault();
        o.onVerdictKey?.("success");
      } else if (e.key === "2") {
        e.preventDefault();
        o.onVerdictKey?.("mistake");
      }
    }
    if (e.key === "Escape" && (state.phase === "running" || state.phase === "stopped" || state.phase === "interrupted")) {
      e.preventDefault();
      o.onVerdictKey?.("discard");
    }
  };

  const onKeyUp = (e: KeyboardEvent) => {
    if (!isSpace(e) || !spaceHandledDown) return;
    spaceHandledDown = false;
    if (!o.isEnabled()) return;
    e.preventDefault();
    o.dispatch({ type: "release", t: e.timeStamp });
  };

  const now = () => o.win.performance.now();
  const onBlur = () => {
    spaceHandledDown = false;
    o.dispatch({ type: "interrupt", t: now(), reason: "focus-lost" });
  };
  const onVisibility = () => {
    if (o.doc.visibilityState === "hidden") {
      spaceHandledDown = false;
      o.dispatch({ type: "interrupt", t: now(), reason: "page-hidden" });
    }
  };

  o.win.addEventListener("keydown", onKeyDown);
  o.win.addEventListener("keyup", onKeyUp);
  o.win.addEventListener("blur", onBlur);
  o.doc.addEventListener("visibilitychange", onVisibility);
  return () => {
    o.win.removeEventListener("keydown", onKeyDown);
    o.win.removeEventListener("keyup", onKeyUp);
    o.win.removeEventListener("blur", onBlur);
    o.doc.removeEventListener("visibilitychange", onVisibility);
  };
}
