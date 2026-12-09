import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { bindTimerInput, type VerdictKey } from "./timerInput";
import { initialTimerState, timerReducer, type TimerEvent } from "./timerMachine";

/**
 * React binding for the timer state machine. The displayed elapsed time is
 * refreshed with requestAnimationFrame; the recorded duration comes only from
 * input-event timestamps inside the reducer.
 */
export function useTimer(enabled: boolean, onVerdictKey: (k: VerdictKey) => void) {
  const [state, dispatch] = useReducer(timerReducer, initialTimerState);
  const stateRef = useRef(state);
  stateRef.current = state;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const verdictRef = useRef(onVerdictKey);
  verdictRef.current = onVerdictKey;
  const [displayMs, setDisplayMs] = useState(0);

  useEffect(
    () =>
      bindTimerInput({
        win: window,
        doc: document,
        dispatch,
        getState: () => stateRef.current,
        isEnabled: () => enabledRef.current && !document.querySelector("dialog[open]"),
        onVerdictKey: (k) => verdictRef.current(k),
      }),
    [],
  );

  // Leaving the trainer view while arming or timing interrupts the attempt.
  useEffect(() => {
    if (!enabled) dispatch({ type: "interrupt", t: performance.now(), reason: "focus-lost" });
  }, [enabled]);

  useEffect(() => {
    if (state.phase !== "holding" && state.phase !== "running") return;
    let raf = 0;
    const loop = () => {
      const t = performance.now();
      if (state.phase === "holding") dispatch({ type: "tick", t });
      else setDisplayMs(t - state.startedAt);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [state]);

  const send = useCallback((e: TimerEvent) => dispatch(e), []);
  return { state, displayMs, send };
}
