import { useEffect, useMemo, useRef, useState } from "react";
import { analyseByColor, fmtMs, fmtPct, mean, topOf } from "../../coach/stats";
import { capitalise, COLOR_HEX, colorMapFor, randomOrientation, type StickerColor } from "../../cube/colors";
import { navigate } from "../../state/router";
import { useStore } from "../../state/store";
import { casesByGroup, getCase, type TrainingCase } from "../../training/cases";
import { randomCaseState } from "../../training/setup";
import { CaseDiagram, CubeIso } from "../../ui/CaseDiagram";
import { Badge } from "../../ui/common";
import type { Probability } from "./ChooseCases";
import { pickNext } from "./TimedDrill";

type Phase = { kind: "ready" } | { kind: "showing"; shownAt: number } | { kind: "answered"; answerId: string; correct: boolean; ms: number };

/**
 * Name-the-case drill. Time runs from when the case is drawn on screen until
 * an answer is clicked (performance.now(), monotonic). The case is drawn from
 * a random angle; PLL is shown in 3D (two sides, as you'd hold the cube),
 * OLL from above. With colour neutrality the whole cube is recoloured as if
 * held with another colour on top (a real rotation, so side colours stay
 * consistent).
 */
export function RecognitionDrill({ selection, probability, tops }: { selection: string[]; probability: Probability; tops: StickerColor[] }) {
  const { data, recordRecognition } = useStore();
  const [caseId, setCaseId] = useState(() => pickNext(selection, null, probability));
  const [phase, setPhase] = useState<Phase>({ kind: "ready" });
  const [variant, setVariant] = useState(0);
  const c = getCase(caseId)!;
  const { state, view } = useMemo(
    () => ({ state: randomCaseState(c, Math.random), view: randomOrientation(tops) }),
    [c, variant], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const colors = colorMapFor(view);
  const neutral = tops.length > 1 || tops[0] !== "yellow";
  const nextBtn = useRef<HTMLButtonElement>(null);

  const answers = casesByGroup(c.set)
    .map(({ group, cases }) => ({ group, cases: cases.filter((x) => selection.includes(x.id)) }))
    .filter((g) => g.cases.length);

  const show = () => setPhase({ kind: "showing", shownAt: performance.now() });
  const next = () => {
    setCaseId((cur) => pickNext(selection, cur, probability));
    setVariant((v) => v + 1);
    show();
  };
  const answer = (x: TrainingCase) => {
    if (phase.kind !== "showing") return;
    const ms = Math.round(performance.now() - phase.shownAt);
    const correct = x.id === c.id;
    recordRecognition({ caseId: c.id, answerId: x.id, correct, durationMs: ms, top: view.top, front: view.front }, selection);
    setPhase({ kind: "answered", answerId: x.id, correct, ms });
  };

  useEffect(() => {
    if (phase.kind === "answered") nextBtn.current?.focus({ preventScroll: true });
  }, [phase.kind]);

  // Enter / Space moves on after an answer.
  useEffect(() => {
    if (phase.kind !== "answered") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Enter" && !(e.target instanceof HTMLButtonElement)) next();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const session = data.sessions.find((s) => s.id === data.activeSessionId && s.mode === "recognition") ?? null;
  const recs = session ? data.recognition.filter((r) => r.sessionId === session.id) : [];
  const right = recs.filter((r) => r.correct);
  const perColor = analyseByColor(c.set, { attempts: [], recognition: recs });

  const label = `Recognition case drawn from a random angle, ${view.top} on top and ${view.front} in front${c.set === "PLL" ? ", 3D view of the top, front and right faces" : ", top view"}. Which case is it?`;

  return (
    <>
      <div className="trainer-layout">
        <div className="card recog-stage" aria-live="polite">
          {phase.kind === "ready" ? (
            <div className="recog-start">
              <p>
                A case will appear from a random angle{neutral ? ` with ${tops.length === 1 ? tops[0] : `one of ${tops.join(", ")}`} on top` : ""}. Click its name as fast as you can — the time from
                appearing to your answer is your recognition time.
              </p>
              <button type="button" className="btn btn-primary btn-lg" onClick={show} data-testid="recog-start">
                Show first case
              </button>
            </div>
          ) : (
            <div className="recog-view" data-testid="recog-view" data-case={phase.kind === "answered" ? c.id : undefined} data-top={view.top} data-front={view.front}>
              {c.set === "PLL" ? (
                <CubeIso state={state} size={260} label={label} colors={colors} />
              ) : (
                <CaseDiagram c={c} state={state} size={230} showArrows={false} colors={colors} />
              )}
              {neutral && (
                <p className="muted small hold-line" data-testid="recog-colors">
                  <span className="swatch" style={{ background: COLOR_HEX[view.top] }} aria-hidden="true" /> {capitalise(view.top)} top
                  {c.set === "PLL" && (
                    <>
                      {" · "}
                      <span className="swatch" style={{ background: COLOR_HEX[view.front] }} aria-hidden="true" /> {view.front} front
                    </>
                  )}
                </p>
              )}
              {phase.kind === "answered" && (
                <div className={`recog-result ${phase.correct ? "ok" : "bad"}`} role="status" data-testid="recog-result">
                  {phase.correct ? (
                    <Badge tone="success">Correct — {c.name}</Badge>
                  ) : (
                    <Badge tone="mistake">
                      It was {c.name}, not {getCase(phase.answerId)?.name}
                    </Badge>
                  )}
                  <span className="mono">{fmtMs(phase.ms)}</span>
                  <button ref={nextBtn} type="button" className="btn btn-secondary btn-sm" onClick={next} data-testid="recog-next">
                    Next case <kbd>Enter</kbd>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="card recog-answers" role="group" aria-label="Which case is it?">
          <h2>Which case is it?</h2>
          {answers.map(({ group, cases }) => (
            <div key={group.id} className="answer-group">
              <h3 className="small-title">{group.name}</h3>
              <div className="answer-buttons">
                {cases.map((x) => (
                  <button
                    key={x.id}
                    type="button"
                    className={`btn btn-secondary answer-btn ${phase.kind === "answered" && x.id === c.id ? "is-answer" : ""}`}
                    disabled={phase.kind !== "showing"}
                    onClick={() => answer(x)}
                    data-testid={`answer-${x.id}`}
                  >
                    {x.set === "OLL" && <CaseDiagram c={x} size={34} showArrows={false} decorative />}
                    {x.short}
                    {x.nickname && x.set === "OLL" && <span className="muted small">{x.nickname}</span>}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h2>This session</h2>
          <div className="row-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigate("stats")}>
              See all stats
            </button>
          </div>
        </div>
        {recs.length === 0 ? (
          <p className="muted">No answers yet.</p>
        ) : (
          <>
            <div className="session-summary" data-testid="recog-summary">
              <Badge tone="neutral">{recs.length} answers</Badge>
              <Badge tone="success">
                {right.length} correct ({fmtPct(right.length / recs.length)})
              </Badge>
              {right.length > 0 && <Badge tone="info">Mean correct answer {fmtMs(mean(right.map((r) => r.durationMs))!)}</Badge>}
            </div>
            {perColor.length > 1 && (
              <div className="session-summary" data-testid="recog-by-color" aria-label="By top colour">
                {perColor.map((p) => (
                  <Badge key={p.color} tone="neutral">
                    <span className="swatch swatch-sm" style={{ background: COLOR_HEX[p.color] }} aria-hidden="true" />
                    {capitalise(p.color)} top: {p.correct}/{p.answers}
                    {p.recognitionMs !== null ? ` · ${fmtMs(p.recognitionMs)}` : ""}
                  </Badge>
                ))}
              </div>
            )}
            <ol className="attempt-list">
              {[...recs].reverse().map((r) => (
                <li key={r.id}>
                  <span>
                    <span className="swatch swatch-sm" style={{ background: COLOR_HEX[topOf(r)] }} title={`${topOf(r)} on top`} aria-label={`${topOf(r)} on top:`} role="img" />
                    {getCase(r.caseId)?.name}
                    {!r.correct && <span className="muted small"> — answered {getCase(r.answerId)?.name}</span>}
                  </span>
                  <span className="mono">{fmtMs(r.durationMs)}</span>
                  {r.correct ? (
                    <Badge tone="success">Correct</Badge>
                  ) : (
                    <Badge tone="mistake">Wrong</Badge>
                  )}
                </li>
              ))}
            </ol>
          </>
        )}
      </div>
    </>
  );
}
