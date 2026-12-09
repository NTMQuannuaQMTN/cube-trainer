import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { caseStats, fmtMs } from "../coach/stats";
import { navigate } from "../state/router";
import { useStore } from "../state/store";
import type { AttemptStatus } from "../storage/model";
import type { TimerState } from "../timer/timerMachine";
import { useTimer } from "../timer/useTimer";
import { getCase, PLL_CASES, PLL_CASE_IDS } from "../training/pll";
import { CaseDiagram } from "../ui/CaseDiagram";
import { Badge, Icon, Notice } from "../ui/common";

function parseCases(param: string | null): string[] {
  const ids = (param ?? "").split(",").filter((id) => PLL_CASE_IDS.includes(id));
  return ids.length ? [...new Set(ids)] : [...PLL_CASE_IDS];
}

function pickNext(selection: string[], current: string | null): string {
  const pool = selection.length > 1 ? selection.filter((c) => c !== current) : selection;
  return pool[Math.floor(Math.random() * pool.length)]!;
}

const fmtClock = (ms: number) => (ms / 1000).toFixed(2);

export function TrainerView({ params, active }: { params: URLSearchParams; active: boolean }) {
  const { data, recordAttempt, update } = useStore();
  const selection = useMemo(() => parseCases(params.get("cases")), [params]);
  const fromRule = params.get("from");
  const [caseId, setCaseId] = useState(() => (selection.length === 1 ? selection[0]! : pickNext(selection, null)));
  const [showAlg, setShowAlg] = useState(false);
  const [lastSaved, setLastSaved] = useState<{ caseId: string; ms: number; status: AttemptStatus } | null>(null);
  const padRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!selection.includes(caseId)) setCaseId(pickNext(selection, null));
  }, [selection, caseId]);

  const c = getCase(caseId)!;

  const verdictRef = useRef<(k: "success" | "mistake" | "discard") => void>(() => {});
  const { state, displayMs, send } = useTimer(active, (k) => verdictRef.current(k));

  const resolve = useCallback(
    (k: "success" | "mistake" | "discard") => {
      if (k === "discard") {
        send({ type: "discard" });
        return;
      }
      if (state.phase !== "stopped") return;
      recordAttempt({ caseId: c.id, algorithmId: c.algorithm.id, durationMs: state.durationMs, status: k }, selection);
      setLastSaved({ caseId: c.id, ms: state.durationMs, status: k });
      send({ type: "resolved" });
      setCaseId(pickNext(selection, c.id));
    },
    [state, c, selection, recordAttempt, send],
  );
  verdictRef.current = resolve;

  const setSelection = (ids: string[]) => {
    navigate("train", { cases: ids.length === PLL_CASE_IDS.length ? undefined : ids.join(","), from: fromRule ?? undefined }, true);
  };
  const focusPad = (e: { detail: number }) => {
    // After a mouse/touch click, move focus off the button so Space drives the timer.
    if (e.detail > 0) padRef.current?.focus({ preventScroll: true });
  };

  const sessionAttempts = data.attempts.filter((a) => a.sessionId === data.activeSessionId);
  const session = data.sessions.find((s) => s.id === data.activeSessionId) ?? null;
  const busy = state.phase === "holding" || state.phase === "ready" || state.phase === "running";

  const onPointerDown = (e: RPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId); // keep receiving pointerup if the finger slides off
    } catch {
      /* capture is a nicety; timing works without it */
    }
    send({ type: "press", t: e.timeStamp });
  };

  return (
    <section className="view" aria-labelledby="train-title">
      <header className="view-header">
        <div>
          <h1 id="train-title">PLL trainer</h1>
          <p className="lede">Set up the case on your own cube, then time your solve of it. You decide whether each attempt was clean.</p>
        </div>
        {fromRule && session?.origin.kind === "recommendation" && (
          <Badge tone="selected">Opened from your suggested next step</Badge>
        )}
      </header>

      <div className="case-picker card" role="group" aria-labelledby="case-picker-label">
        <div className="card-head">
          <h2 id="case-picker-label">Cases to practise</h2>
          <span className="muted small">{selection.length > 1 ? `Mixed practice: ${selection.length} cases in random order` : "Single case"}</span>
        </div>
        <div className="chips">
          {PLL_CASES.map((pc) => {
            const on = selection.includes(pc.id);
            return (
              <button
                key={pc.id}
                type="button"
                className={`chip ${on ? "chip-on" : ""}`}
                aria-pressed={on}
                disabled={busy}
                onClick={(e) => {
                  if (on && selection.length === 1) return;
                  setSelection(on ? selection.filter((x) => x !== pc.id) : PLL_CASE_IDS.filter((x) => x === pc.id || selection.includes(x)));
                  focusPad(e);
                }}
                data-testid={`chip-${pc.id}`}
              >
                <CaseDiagram c={pc} size={44} showArrows={false} decorative />
                <span>{pc.id}</span>
                {on && <Icon name="check" size={14} />}
              </button>
            );
          })}
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy || selection.length === PLL_CASE_IDS.length} onClick={(e) => { setSelection([...PLL_CASE_IDS]); focusPad(e); }}>
            Select all six
          </button>
        </div>
      </div>

      <div className="trainer-layout">
        <div className="card case-card" aria-live="polite">
          <div className="case-top">
            <CaseDiagram c={c} size={196} />
            <div>
              <h2 className="case-name" data-testid="current-case">{c.name}</h2>
              <p>{c.summary}</p>
              <Badge tone="success">Setup and algorithm checked by automated tests</Badge>
            </div>
          </div>
          <ol className="steps">
            <li>
              Start from a <strong>solved cube</strong>, yellow on top and green in front.
            </li>
            <li>
              Apply this case setup:
              <code className="alg" data-testid="setup-moves">{c.setup.moves}</code>
              <span className="muted small">A practice setup (the algorithm in reverse), not an official competition scramble.</span>
            </li>
            <li>Check that the top layer matches the diagram, then start the timer.</li>
          </ol>
          <div className="alg-hint">
            <button type="button" className="btn btn-ghost btn-sm" aria-expanded={showAlg} aria-controls="alg-hint" onClick={(e) => { setShowAlg((v) => !v); focusPad(e); }}>
              {showAlg ? "Hide algorithm" : "Show algorithm"}
            </button>
            <div id="alg-hint" hidden={!showAlg}>
              <code className="alg" data-testid="algorithm">{c.algorithm.moves}</code>
              {c.algorithm.note && <p className="muted small">{c.algorithm.note}</p>}
            </div>
          </div>
        </div>

        <div className="timer-col">
          <TimerPad state={state} displayMs={displayMs} padRef={padRef} onPointerDown={onPointerDown} send={send} />
          {state.phase === "stopped" && (
            <div className="card verdict" role="group" aria-label="How did this attempt go?">
              <p>
                <strong>{fmtClock(state.durationMs)} s</strong> on {c.name}. How did it go?
              </p>
              <div className="verdict-buttons">
                <button type="button" className="btn btn-success" onClick={() => resolve("success")} data-testid="verdict-success">
                  <Icon name="check" /> Successful <kbd>1</kbd>
                </button>
                <button type="button" className="btn btn-mistake" onClick={() => resolve("mistake")} data-testid="verdict-mistake">
                  <Icon name="cross" /> Mistake <kbd>2</kbd>
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => resolve("discard")} data-testid="verdict-discard">
                  Discard <kbd>Esc</kbd>
                </button>
              </div>
              <p className="muted small">The app can't see your cube — only you know whether the case was solved cleanly.</p>
            </div>
          )}
          {state.phase === "interrupted" && (
            <Notice tone="warning" title="Attempt interrupted — not saved" role="alert">
              The timer stopped because {state.reason === "page-hidden" ? "the page was hidden" : state.reason === "touch-cancelled" ? "the touch was cancelled" : "the window lost focus"} after {fmtClock(state.elapsedMs)} s. That time isn't reliable, so it wasn't recorded.{" "}
              <button type="button" className="link-btn" onClick={() => send({ type: "discard" })}>
                Dismiss
              </button>
            </Notice>
          )}
          {state.phase === "running" && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => send({ type: "discard" })}>
              Cancel this attempt (not saved)
            </button>
          )}
          {lastSaved && state.phase === "idle" && (
            <p className="saved-line" role="status">
              Saved: {getCase(lastSaved.caseId)?.name} {fmtClock(lastSaved.ms)} s —{" "}
              {lastSaved.status === "success" ? <Badge tone="success">Successful</Badge> : <Badge tone="mistake">Mistake</Badge>}
            </p>
          )}
          {state.phase === "idle" && state.notice === "discarded" && <p className="muted small" role="status">Attempt discarded.</p>}
          {state.phase === "idle" && state.notice === "interruption-reset" && <p className="muted small" role="status">Timer reset because the window lost focus.</p>}
        </div>
      </div>

      <SessionPanel
        attempts={sessionAttempts}
        session={session}
        onNewSession={() => update((d) => ({ ...d, activeSessionId: null }))}
      />
    </section>
  );
}

function TimerPad(props: {
  state: TimerState;
  displayMs: number;
  padRef: React.RefObject<HTMLDivElement | null>;
  onPointerDown: (e: RPointerEvent<HTMLDivElement>) => void;
  send: ReturnType<typeof useTimer>["send"];
}) {
  const { state, displayMs, send } = props;
  const shown =
    state.phase === "running" ? displayMs : state.phase === "stopped" ? state.durationMs : state.phase === "interrupted" ? state.elapsedMs : 0;
  const hint: Record<TimerState["phase"], string> = {
    idle: "Hold Space — or press and hold here — until it says Ready",
    holding: "Keep holding…",
    ready: "Ready — release to start",
    running: "Press Space or tap to stop",
    stopped: "Mark the attempt to continue",
    interrupted: "Hold to start a new attempt",
  };
  return (
    <div
      ref={props.padRef}
      className={`timer-pad phase-${state.phase}`}
      tabIndex={0}
      aria-label="Timer"
      aria-describedby="timer-hint"
      onPointerDown={props.onPointerDown}
      onPointerUp={(e) => send({ type: "release", t: e.timeStamp })}
      onPointerCancel={(e) => send({ type: "interrupt", t: e.timeStamp, reason: "touch-cancelled" })}
      onContextMenu={(e) => e.preventDefault()}
      data-testid="timer-pad"
      data-phase={state.phase}
    >
      <div className="timer-state">
        {state.phase === "ready" && <Badge tone="success">Ready</Badge>}
        {state.phase === "holding" && <Badge tone="warning">Hold</Badge>}
        {state.phase === "running" && <Badge tone="info">Timing</Badge>}
        {state.phase === "interrupted" && <Badge tone="warning">Interrupted</Badge>}
      </div>
      <div className="timer-digits" data-testid="timer-digits">
        {fmtClock(shown)}
      </div>
      <div id="timer-hint" className="timer-hint" aria-live="polite">
        {hint[state.phase]}
      </div>
    </div>
  );
}

function SessionPanel({
  attempts,
  session,
  onNewSession,
}: {
  attempts: ReturnType<typeof useStore>["data"]["attempts"];
  session: ReturnType<typeof useStore>["data"]["sessions"][number] | null;
  onNewSession: () => void;
}) {
  const stats = caseStats(attempts);
  const ok = attempts.filter((a) => a.status === "success").length;
  return (
    <div className="card session-card" aria-labelledby="session-title">
      <div className="card-head">
        <h2 id="session-title">This session</h2>
        <div className="row-actions">
          {attempts.length > 0 && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={onNewSession}>
              Start a new session
            </button>
          )}
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => navigate("next")} data-testid="finish-session">
            Finish & see next step
          </button>
        </div>
      </div>
      {attempts.length === 0 ? (
        <p className="muted">{session ? "Session started — no attempts yet." : "No attempts yet. Your first timed attempt starts a session."}</p>
      ) : (
        <>
          <div className="session-summary" data-testid="session-summary">
            <Badge tone="neutral">{attempts.length} attempt{attempts.length === 1 ? "" : "s"}</Badge>
            <Badge tone="success">{ok} successful</Badge>
            <Badge tone="mistake">{attempts.length - ok} mistake{attempts.length - ok === 1 ? "" : "s"}</Badge>
          </div>
          <table className="stats-table">
            <caption className="muted small">Drill timer · statistics use successful attempts of the same case and algorithm</caption>
            <thead>
              <tr>
                <th scope="col">Case</th>
                <th scope="col">Attempts</th>
                <th scope="col">Mistakes</th>
                <th scope="col">Best</th>
                <th scope="col">Median</th>
              </tr>
            </thead>
            <tbody>
              {stats.map((s) => (
                <tr key={`${s.caseId}-${s.algorithmId}`}>
                  <th scope="row">{getCase(s.caseId)?.name ?? s.caseId}</th>
                  <td>{s.total}</td>
                  <td>{s.mistakes}</td>
                  <td className="mono">{s.bestMs !== null ? fmtMs(s.bestMs) : "—"}</td>
                  <td className="mono">{s.medianMs !== null ? fmtMs(s.medianMs) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h3 className="small-title">Attempts (newest first)</h3>
          <ol className="attempt-list" data-testid="attempt-list">
            {[...attempts].reverse().map((a) => (
              <li key={a.id}>
                <span>{getCase(a.caseId)?.name ?? a.caseId}</span>
                <span className="mono">{fmtMs(a.durationMs)}</span>
                {a.status === "success" ? <Badge tone="success">Successful</Badge> : <Badge tone="mistake">Mistake</Badge>}
              </li>
            ))}
          </ol>
        </>
      )}
    </div>
  );
}
