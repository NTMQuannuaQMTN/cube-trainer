import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { fmtMs, fmtTps, mean, tpsOf } from "../../coach/stats";
import { colorMapFor, COLOR_HEX, randomOrientation, type Orientation, type StickerColor } from "../../cube/colors";
import { fromAlg, normalizeRotation } from "../../cube/facelets";
import { hrefFor, navigate } from "../../state/router";
import { chosenAlg, knownAlgs } from "../../state/selectors";
import { useStore } from "../../state/store";
import type { Attempt, AttemptStatus, PracticeSession } from "../../storage/model";
import type { TimerState } from "../../timer/timerMachine";
import { useTimer } from "../../timer/useTimer";
import { algorithmKey, moveCount } from "../../training/algorithms";
import { getCase } from "../../training/cases";
import type { GeneratedSetup } from "../../training/setup";
import { makeSetup } from "../../training/setupClient";
import { CaseDiagram } from "../../ui/CaseDiagram";
import { Badge, Icon, Notice } from "../../ui/common";
import type { Probability } from "./ChooseCases";

/** Pick the next case: balanced (uniform, avoiding an immediate repeat) or realistic (weighted by real-solve probability). */
export function pickNext(selection: readonly string[], current: string | null, probability: Probability, rng = Math.random): string {
  const pool = selection.length > 1 ? selection.filter((c) => c !== current) : [...selection];
  if (probability === "balanced") return pool[Math.floor(rng() * pool.length)]!;
  const weights = pool.map((id) => getCase(id)?.probability ?? 0);
  let r = rng() * weights.reduce((s, w) => s + w, 0);
  for (let i = 0; i < pool.length; i++) {
    r -= weights[i]!;
    if (r < 0) return pool[i]!;
  }
  return pool[pool.length - 1]!;
}

interface Item {
  key: number;
  caseId: string;
  setup: Promise<GeneratedSetup>;
  /** How to hold the cube before applying the setup (colour neutrality). */
  view: Orientation;
}

type SetupState = { kind: "loading" } | { kind: "ready"; setup: GeneratedSetup } | { kind: "error"; message: string };

const fmtClock = (ms: number) => (ms / 1000).toFixed(2);

export function TimedDrill({
  selection,
  probability,
  tops,
  active,
}: {
  selection: string[];
  probability: Probability;
  tops: StickerColor[];
  active: boolean;
}) {
  const { data, recordAttempt, update } = useStore();
  const dataRef = useRef(data);
  dataRef.current = data;
  const keyRef = useRef(0);

  const makeItem = useCallback((caseId: string): Item => {
    const c = getCase(caseId)!;
    const setup = makeSetup(c, knownAlgs(dataRef.current, c));
    setup.catch(() => {}); // handled where it's shown
    return { key: ++keyRef.current, caseId, setup, view: randomOrientation(tops) };
  }, [tops]);

  const [item, setItem] = useState<Item>(() => makeItem(pickNext(selection, null, probability)));
  const nextRef = useRef<Item | null>(null);
  const [setupState, setSetupState] = useState<SetupState>({ kind: "loading" });
  const [showHint, setShowHint] = useState(false);
  const [lastSaved, setLastSaved] = useState<{ attempt: Attempt } | null>(null);
  const padRef = useRef<HTMLDivElement>(null);

  // Resolve the current setup; prepare the following case in the background.
  useEffect(() => {
    let alive = true;
    setSetupState({ kind: "loading" });
    item.setup.then(
      (setup) => alive && setSetupState({ kind: "ready", setup }),
      (e: unknown) => alive && setSetupState({ kind: "error", message: e instanceof Error ? e.message : String(e) }),
    );
    nextRef.current = makeItem(pickNext(selection, item.caseId, probability));
    return () => {
      alive = false;
    };
  }, [item, makeItem, selection, probability]);

  const c = getCase(item.caseId)!;
  const alg = chosenAlg(data, c);

  const advance = () => {
    setShowHint(false);
    setItem(nextRef.current ?? makeItem(pickNext(selection, item.caseId, probability)));
  };
  const retrySetup = () => setItem(makeItem(item.caseId));

  const verdictRef = useRef<(k: "success" | "mistake" | "discard") => void>(() => {});
  const { state, displayMs, send } = useTimer(active, (k) => verdictRef.current(k));

  const resolve = useCallback(
    (k: "success" | "mistake" | "discard") => {
      if (k === "discard") {
        send({ type: "discard" });
        return;
      }
      if (state.phase !== "stopped") return;
      const attempt = recordAttempt(
        {
          caseId: c.id,
          algorithmId: algorithmKey(alg.alg),
          alg: alg.alg,
          moves: moveCount(alg.alg),
          setup: setupState.kind === "ready" ? setupState.setup.moves : null,
          durationMs: state.durationMs,
          status: k as AttemptStatus,
          top: item.view.top,
          front: item.view.front,
        },
        selection,
      );
      setLastSaved({ attempt });
      send({ type: "resolved" });
      advance();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state, c, alg.alg, setupState, selection, recordAttempt, send, item.view],
  );
  verdictRef.current = resolve;

  const focusPad = (e: { detail: number }) => {
    if (e.detail > 0) padRef.current?.focus({ preventScroll: true });
  };

  const setupView = useMemo(() => {
    if (setupState.kind !== "ready") return null;
    return normalizeRotation(fromAlg(setupState.setup.moves));
  }, [setupState]);

  const session = data.sessions.find((s) => s.id === data.activeSessionId && s.mode === "timed") ?? null;
  const sessionAttempts = session ? data.attempts.filter((a) => a.sessionId === session.id) : [];

  const onPointerDown = (e: RPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* capture is a nicety; timing works without it */
    }
    send({ type: "press", t: e.timeStamp });
  };

  return (
    <>
      <div className="trainer-layout">
        <div className="card case-card" aria-live="polite">
          <ol className="steps">
            <li data-testid="hold-colors" data-top={item.view.top} data-front={item.view.front}>
              Hold your cube <strong>solved</strong>,{" "}
              <span className="hold-line">
                <span className="swatch" style={{ background: COLOR_HEX[item.view.top] }} aria-hidden="true" />
                <strong>{item.view.top}</strong> on top
              </span>{" "}
              and{" "}
              <span className="hold-line">
                <span className="swatch" style={{ background: COLOR_HEX[item.view.front] }} aria-hidden="true" />
                <strong>{item.view.front}</strong> in front
              </span>
              .
            </li>
            <li>
              Apply this setup:
              {setupState.kind === "loading" && (
                <code className="alg alg-loading" data-testid="setup-moves" aria-busy="true">
                  Generating a setup…
                </code>
              )}
              {setupState.kind === "ready" && (
                <code className="alg alg-setup" data-testid="setup-moves">
                  {setupState.setup.moves}
                </code>
              )}
              {setupState.kind === "error" && (
                <Notice tone="warning" title="Couldn't generate a setup" role="alert">
                  {setupState.message}{" "}
                  <button type="button" className="link-btn" onClick={retrySetup}>
                    Try again
                  </button>
                </Notice>
              )}
              <span className="muted small">
                A scramble-style setup from a solver, checked to give this case from a random angle — not the algorithm reversed. A new one each time.
              </span>
            </li>
            <li>Start the timer, recognise the case, and solve it.</li>
          </ol>
          <div className="alg-hint">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              aria-expanded={showHint}
              aria-controls="case-hint"
              onClick={(e) => {
                setShowHint((v) => !v);
                focusPad(e);
              }}
              data-testid="toggle-hint"
            >
              {showHint ? "Hide case & algorithm" : "Show case & algorithm"}
            </button>
            <div id="case-hint" hidden={!showHint}>
              <div className="case-top">
                <CaseDiagram c={c} state={setupView ?? undefined} size={150} colors={colorMapFor(item.view)} />
                <div>
                  <h2 className="case-name" data-testid="current-case">
                    {c.name}
                    {c.nickname && <span className="muted small"> {c.nickname}</span>}
                  </h2>
                  <p className="muted small">Diagram shows the top layer as your setup leaves it.</p>
                </div>
              </div>
              <code className="alg" data-testid="algorithm">
                {alg.alg}
              </code>
              <p className="muted small">
                {alg.source === "main" ? "Main algorithm" : alg.source === "custom" ? "Your own algorithm" : "Alternative algorithm"} · {moveCount(alg.alg)} moves (STM) ·{" "}
                <a href={hrefFor("algs", { case: c.id })}>change algorithm</a>. Turn the top layer first if the case faces another way.
              </p>
            </div>
          </div>
        </div>

        <div className="timer-col">
          <TimerPad state={state} displayMs={displayMs} padRef={padRef} onPointerDown={onPointerDown} send={send} />
          {state.phase === "stopped" && (
            <div className="card verdict" role="group" aria-label="How did this attempt go?">
              <p>
                <strong>{fmtClock(state.durationMs)} s</strong> · {fmtTps(moveCount(alg.alg) / (state.durationMs / 1000))} TPS on {c.name}. How did it go?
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
              The timer stopped because {state.reason === "page-hidden" ? "the page was hidden" : state.reason === "touch-cancelled" ? "the touch was cancelled" : "the window lost focus"} after{" "}
              {fmtClock(state.elapsedMs)} s. That time isn't reliable, so it wasn't recorded.{" "}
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
              Saved: {getCase(lastSaved.attempt.caseId)?.name} {fmtClock(lastSaved.attempt.durationMs)} s · {fmtTps(tpsOf(lastSaved.attempt))} TPS —{" "}
              {lastSaved.attempt.status === "success" ? <Badge tone="success">Successful</Badge> : <Badge tone="mistake">Mistake</Badge>}
            </p>
          )}
          {state.phase === "idle" && state.notice === "discarded" && (
            <p className="muted small" role="status">
              Attempt discarded.
            </p>
          )}
          {state.phase === "idle" && state.notice === "interruption-reset" && (
            <p className="muted small" role="status">
              Timer reset because the window lost focus.
            </p>
          )}
          {state.phase === "idle" && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={advance} data-testid="skip-case">
              Skip this case
            </button>
          )}
        </div>
      </div>

      <SessionPanel attempts={sessionAttempts} session={session} onNewSession={() => update((d) => ({ ...d, activeSessionId: null }))} />
    </>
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

function SessionPanel({ attempts, session, onNewSession }: { attempts: Attempt[]; session: PracticeSession | null; onNewSession: () => void }) {
  const ok = attempts.filter((a) => a.status === "success");
  const perCase = useMemo(() => {
    const m = new Map<string, Attempt[]>();
    for (const a of attempts) m.set(a.caseId, [...(m.get(a.caseId) ?? []), a]);
    return [...m.entries()].map(([caseId, list]) => {
      const good = list.filter((a) => a.status === "success");
      return {
        caseId,
        total: list.length,
        mistakes: list.length - good.length,
        best: good.length ? Math.min(...good.map((a) => a.durationMs)) : null,
        mean: mean(good.map((a) => a.durationMs)),
        tps: mean(good.map(tpsOf)),
      };
    });
  }, [attempts]);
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
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigate("stats")}>
            See all stats
          </button>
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
            <Badge tone="neutral">
              {attempts.length} attempt{attempts.length === 1 ? "" : "s"}
            </Badge>
            <Badge tone="success">{ok.length} successful</Badge>
            <Badge tone="mistake">
              {attempts.length - ok.length} mistake{attempts.length - ok.length === 1 ? "" : "s"}
            </Badge>
            {ok.length > 0 && <Badge tone="info">{fmtTps(mean(ok.map(tpsOf))!)} TPS average</Badge>}
          </div>
          <div className="table-scroll">
            <table className="stats-table">
              <caption className="muted small">Drill timer · times and TPS use successful attempts · TPS = algorithm moves (STM) ÷ time, including recognition</caption>
              <thead>
                <tr>
                  <th scope="col">Case</th>
                  <th scope="col">Attempts</th>
                  <th scope="col">Mistakes</th>
                  <th scope="col">Best</th>
                  <th scope="col">Mean</th>
                  <th scope="col">TPS</th>
                </tr>
              </thead>
              <tbody>
                {perCase.map((s) => (
                  <tr key={s.caseId}>
                    <th scope="row">{getCase(s.caseId)?.name ?? s.caseId}</th>
                    <td>{s.total}</td>
                    <td>{s.mistakes}</td>
                    <td className="mono">{s.best !== null ? fmtMs(s.best) : "—"}</td>
                    <td className="mono">{s.mean !== null ? fmtMs(s.mean) : "—"}</td>
                    <td className="mono">{s.tps !== null ? fmtTps(s.tps) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <h3 className="small-title">Attempts (newest first)</h3>
          <ol className="attempt-list attempt-list-4" data-testid="attempt-list">
            {[...attempts].reverse().map((a) => (
              <li key={a.id}>
                <span>{getCase(a.caseId)?.name ?? a.caseId}</span>
                <span className="mono">{fmtMs(a.durationMs)}</span>
                <span className="mono muted">{fmtTps(tpsOf(a))} TPS</span>
                {a.status === "success" ? <Badge tone="success">Successful</Badge> : <Badge tone="mistake">Mistake</Badge>}
              </li>
            ))}
          </ol>
        </>
      )}
    </div>
  );
}
