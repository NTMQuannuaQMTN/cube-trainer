import { describe, expect, it } from "vitest";
import {
  HOLD_MS,
  initialTimerState,
  isInteractiveTarget,
  timerReducer,
  type TimerEvent,
  type TimerState,
} from "../../src/timer/timerMachine";

const run = (events: TimerEvent[], from: TimerState = initialTimerState) => events.reduce(timerReducer, from);

describe("timer state machine", () => {
  it("arms on hold, starts on release, stops on press with event-based duration", () => {
    let s = run([{ type: "press", t: 1000 }]);
    expect(s.phase).toBe("holding");
    s = run([{ type: "tick", t: 1000 + HOLD_MS - 1 }], s);
    expect(s.phase).toBe("holding");
    s = run([{ type: "tick", t: 1000 + HOLD_MS }], s);
    expect(s.phase).toBe("ready");
    s = run([{ type: "release", t: 1500 }], s);
    expect(s).toEqual({ phase: "running", startedAt: 1500 });
    s = run([{ type: "press", t: 3734.5 }], s);
    expect(s).toEqual({ phase: "stopped", durationMs: 2234.5, keyStillDown: true });
  });

  it("duration does not depend on how many display ticks happened", () => {
    const noTicks = run([{ type: "press", t: 0 }, { type: "tick", t: 400 }, { type: "release", t: 500 }, { type: "press", t: 2500 }]);
    const manyTicks = run([
      { type: "press", t: 0 },
      ...Array.from({ length: 50 }, (_, i): TimerEvent => ({ type: "tick", t: i * 16 })),
      { type: "release", t: 500 },
      ...Array.from({ length: 120 }, (_, i): TimerEvent => ({ type: "tick", t: 500 + i * 16 })),
      { type: "press", t: 2500 },
    ]);
    expect(noTicks).toEqual(manyTicks);
    expect(noTicks).toMatchObject({ durationMs: 2000 });
  });

  it("does not start if released before the hold time", () => {
    const s = run([{ type: "press", t: 0 }, { type: "tick", t: 100 }, { type: "release", t: 150 }]);
    expect(s).toEqual({ phase: "idle", notice: "released-too-early" });
  });

  it("starts on a late release even if no tick promoted the state", () => {
    const s = run([{ type: "press", t: 0 }, { type: "release", t: HOLD_MS + 50 }]);
    expect(s).toEqual({ phase: "running", startedAt: HOLD_MS + 50 });
  });

  it("ignores key-repeat presses in every phase", () => {
    const states: TimerState[] = [
      initialTimerState,
      { phase: "holding", pressedAt: 0 },
      { phase: "ready", pressedAt: 0 },
      { phase: "running", startedAt: 0 },
      { phase: "stopped", durationMs: 10, keyStillDown: true },
    ];
    for (const s of states) expect(timerReducer(s, { type: "press", t: 999, repeat: true })).toBe(s);
  });

  it("swallows the stop-key release and does not start another attempt", () => {
    let s = run([{ type: "press", t: 0 }, { type: "release", t: 400 }, { type: "press", t: 2000 }]);
    s = run([{ type: "release", t: 2100 }], s);
    expect(s).toEqual({ phase: "stopped", durationMs: 1600, keyStillDown: false });
    // Pressing again before a verdict does nothing.
    s = run([{ type: "press", t: 2500 }, { type: "release", t: 3000 }], s);
    expect(s.phase).toBe("stopped");
    // After recording the verdict the timer is idle; a stray release is ignored.
    s = run([{ type: "resolved" }, { type: "release", t: 3100 }], s);
    expect(s).toEqual({ phase: "idle", notice: null });
  });

  it("interrupting a running attempt marks it interrupted instead of producing a result", () => {
    const s = run([{ type: "press", t: 0 }, { type: "release", t: 400 }, { type: "interrupt", t: 1400, reason: "focus-lost" }]);
    expect(s).toEqual({ phase: "interrupted", elapsedMs: 1000, reason: "focus-lost" });
    // A later stop press can't turn it into a result; it starts a fresh hold instead.
    expect(timerReducer(s, { type: "press", t: 5000 }).phase).toBe("holding");
  });

  it("interrupting while arming resets to idle with a notice", () => {
    expect(run([{ type: "press", t: 0 }, { type: "interrupt", t: 10, reason: "page-hidden" }])).toEqual({
      phase: "idle",
      notice: "interruption-reset",
    });
  });

  it("an interruption after stopping keeps the captured result", () => {
    const s = run([{ type: "press", t: 0 }, { type: "release", t: 400 }, { type: "press", t: 1400 }, { type: "interrupt", t: 1500, reason: "focus-lost" }]);
    expect(s).toEqual({ phase: "stopped", durationMs: 1000, keyStillDown: false });
  });

  it("explicit discard resets from any phase", () => {
    for (const s of [
      { phase: "running", startedAt: 0 } as TimerState,
      { phase: "stopped", durationMs: 5, keyStillDown: false } as TimerState,
      { phase: "interrupted", elapsedMs: 5, reason: "focus-lost" } as TimerState,
    ]) {
      expect(timerReducer(s, { type: "discard" })).toEqual({ phase: "idle", notice: "discarded" });
    }
  });
});

describe("keyboard context", () => {
  const el = (matches: boolean, editable = false) =>
    ({ closest: () => (matches ? {} : null), isContentEditable: editable }) as unknown as EventTarget;
  it("treats inputs, buttons and other controls as interactive", () => {
    expect(isInteractiveTarget(el(true))).toBe(true);
    expect(isInteractiveTarget(el(false, true))).toBe(true);
  });
  it("lets the timer handle Space on non-interactive targets", () => {
    expect(isInteractiveTarget(el(false))).toBe(false);
    expect(isInteractiveTarget(null)).toBe(false);
  });
});
