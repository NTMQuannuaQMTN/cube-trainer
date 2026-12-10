import { useMemo } from "react";
import { analyseByColor, analyseSet, fmtMs, fmtPct, fmtTps, mean, type CaseAnalysis } from "../../coach/stats";
import { capitalise, COLOR_HEX, STICKER_COLORS, type StickerColor } from "../../cube/colors";
import { hrefFor } from "../../state/router";
import { chosenAlg, statusOf } from "../../state/selectors";
import { useStore } from "../../state/store";
import type { LearningStatus, TrainMode } from "../../storage/model";
import { casesOf, getCase, type CaseSet, type TrainingCase } from "../../training/cases";
import { CaseDiagram } from "../../ui/CaseDiagram";
import { Badge, Icon } from "../../ui/common";

export type Probability = "balanced" | "realistic";

interface Props {
  set: CaseSet;
  mode: TrainMode;
  probability: Probability;
  /** Colours the cube may be held with on top (colour neutrality). */
  tops: StickerColor[];
  selection: string[];
  onChange: (p: { set?: CaseSet; mode?: TrainMode; probability?: Probability; selection?: string[]; tops?: StickerColor[] }) => void;
  onStart: () => void;
}

export const STATUS_LABEL: Record<LearningStatus, string> = { unlearned: "Unlearned", learning: "Learning", finished: "Finished" };
export const STATUS_TONE = { unlearned: "neutral", learning: "warning", finished: "success" } as const;

const TOP_PRESETS: { label: string; tops: StickerColor[] }[] = [
  { label: "Yellow only", tops: ["yellow"] },
  { label: "Yellow & white", tops: ["yellow", "white"] },
  { label: "Any colour", tops: [...STICKER_COLORS] },
];

export function ChooseCases({ set, mode, probability, tops, selection, onChange, onStart }: Props) {
  const { data, setStatus } = useStore();
  const groups = useMemo(
    () => analyseSet(set, { attempts: data.attempts, recognition: data.recognition, reviews: data.reviews }),
    [set, data.attempts, data.recognition, data.reviews],
  );
  const all = groups.flatMap((g) => g.cases);
  const byColor = useMemo(() => analyseByColor(set, data), [set, data]);
  const toggleTop = (col: StickerColor) => {
    const next = tops.includes(col) ? tops.filter((t) => t !== col) : [...tops, col];
    if (next.length) onChange({ tops: STICKER_COLORS.filter((t) => next.includes(t)) });
  };
  const colorNote = (col: StickerColor) => {
    const st = byColor.find((x) => x.color === col);
    if (!st) return null;
    if (mode === "recognition") return st.answers ? `${fmtPct(st.accuracy!)}${st.recognitionMs !== null ? ` · ${fmtMs(st.recognitionMs)}` : ""}` : null;
    return st.meanMs !== null ? fmtMs(st.meanMs) : null;
  };
  const neutral = tops.length > 1 || tops[0] !== "yellow";
  const selected = new Set(selection);
  const setSel = (ids: Iterable<string>) => {
    const s = new Set(ids);
    onChange({ selection: casesOf(set).map((c) => c.id).filter((id) => s.has(id)) });
  };
  const toggle = (id: string) => {
    const s = new Set(selected);
    if (s.has(id)) s.delete(id);
    else s.add(id);
    setSel(s);
  };

  const practised = all.filter((a) => a.attempts > 0);
  const slowest = [...all].filter((a) => a.meanMs !== null).sort((a, b) => b.meanMs! - a.meanMs!).slice(0, 5);
  const shaky = [...all].filter((a) => a.mistakes > 0).sort((a, b) => a.successRate! - b.successRate! || b.mistakes - a.mistakes).slice(0, 5);
  const fromSolves = all.filter((a) => a.solves.seen > 0);
  const recWeak = [...all]
    .filter((a) => a.recognition.answers > 0 && a.recognition.correct < a.recognition.answers)
    .sort((a, b) => a.recognition.correct / a.recognition.answers - b.recognition.correct / b.recognition.answers)
    .slice(0, 5);
  const byStatus = (s: LearningStatus) => casesOf(set).filter((c) => statusOf(data, c.id) === s).map((c) => c.id);
  const okTimes = data.attempts.filter((a) => a.status === "success" && getCase(a.caseId)?.set === set);
  const overallTps = mean(okTimes.map((a) => a.moves / (a.durationMs / 1000)));
  const recAll = data.recognition.filter((r) => getCase(r.caseId)?.set === set);

  const presets: { label: string; ids: string[]; title: string }[] = [
    { label: "Slowest 5", ids: slowest.map((a) => a.caseId), title: "Cases with the highest mean drill time" },
    { label: "Most mistakes", ids: shaky.map((a) => a.caseId), title: "Cases with the lowest share of clean attempts" },
    { label: "Seen in my solves", ids: fromSolves.map((a) => a.caseId), title: "Cases you identified in reviewed solves" },
    { label: "Misrecognised", ids: recWeak.map((a) => a.caseId), title: "Cases you named wrongly in the recognition drill" },
    { label: "Learning", ids: byStatus("learning"), title: "Cases marked Learning" },
    { label: "Unlearned", ids: byStatus("unlearned"), title: "Cases not marked Learning or Finished" },
    { label: "Finished", ids: byStatus("finished"), title: "Cases marked Finished" },
  ];

  return (
    <>
      <div className="card chooser-controls">
        <div className="seg-row">
          <div className="seg" role="group" aria-label="Case set">
            {(["PLL", "OLL"] as const).map((s) => (
              <button key={s} type="button" className="seg-btn" aria-pressed={set === s} onClick={() => onChange({ set: s, selection: [] })} data-testid={`set-${s}`}>
                {s} <span className="muted small">{casesOf(s).length}</span>
              </button>
            ))}
          </div>
          <div className="seg" role="group" aria-label="Practice mode">
            <button type="button" className="seg-btn" aria-pressed={mode === "timed"} onClick={() => onChange({ mode: "timed" })} data-testid="mode-timed">
              <Icon name="clock" size={16} /> Timed execution
            </button>
            <button type="button" className="seg-btn" aria-pressed={mode === "recognition"} onClick={() => onChange({ mode: "recognition" })} data-testid="mode-recognition">
              <Icon name="target" size={16} /> Recognition
            </button>
          </div>
          <div className="seg" role="group" aria-label="How often each case comes up">
            <button type="button" className="seg-btn" aria-pressed={probability === "balanced"} onClick={() => onChange({ probability: "balanced" })} title="Every selected case equally often">
              Balanced
            </button>
            <button type="button" className="seg-btn" aria-pressed={probability === "realistic"} onClick={() => onChange({ probability: "realistic" })} title="As often as each case occurs in real solves">
              Realistic
            </button>
          </div>
        </div>
        <div className="top-colors">
          <span className="field-label" id="top-colors-label">
            Top colour
          </span>
          <div className="swatches" role="group" aria-labelledby="top-colors-label">
            {STICKER_COLORS.map((col) => {
              const on = tops.includes(col);
              const note = colorNote(col);
              return (
                <button
                  key={col}
                  type="button"
                  className="swatch-btn"
                  aria-pressed={on}
                  aria-disabled={on && tops.length === 1 ? true : undefined}
                  title={on && tops.length === 1 ? "Keep at least one top colour" : `${on ? "Don't use" : "Also use"} ${col} on top`}
                  onClick={() => toggleTop(col)}
                  data-testid={`top-${col}`}
                >
                  <span className="swatch" style={{ background: COLOR_HEX[col] }} aria-hidden="true" />
                  {capitalise(col)}
                  {note && <span className="muted small mono">{note}</span>}
                </button>
              );
            })}
          </div>
          <div className="row-actions">
            {TOP_PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                className="btn btn-ghost btn-sm"
                aria-pressed={p.tops.length === tops.length && p.tops.every((t) => tops.includes(t))}
                onClick={() => onChange({ tops: p.tops })}
                data-testid={`top-preset-${p.label.toLowerCase().replace(/[^a-z]+/g, "-")}`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>
        <p className="muted small mode-explain">
          {mode === "timed"
            ? "Timed execution: apply a generated setup to your cube, then time yourself recognising and solving the case. TPS uses your chosen algorithm's move count."
            : "Recognition: the case appears on screen from a random angle; name it as fast as you can. No cube needed."}{" "}
          {probability === "realistic" ? "Cases come up as often as in real solves." : "Each selected case comes up equally often."}{" "}
          {neutral
            ? mode === "timed"
              ? `Colour neutral: before each setup you're told which colour to hold on top (${tops.join(", ")}) and which in front.`
              : `Colour neutral: each case is shown with ${tops.length === 1 ? tops[0] : `one of ${tops.join(", ")}`} on top and a matching colour in front, as if you held the cube that way.`
            : "Yellow on top, green in front."}
          {byColor.length > 0 && ` Numbers under each colour are your ${mode === "recognition" ? "recognition accuracy and mean correct time" : "mean clean drill time"} with it on top.`}
        </p>
      </div>

      <div className="card overview" data-testid="set-overview">
        <h2>Your {set} so far</h2>
        <dl className="kpis">
          <div>
            <dt>Cases practised</dt>
            <dd>
              {practised.length}/{all.length}
            </dd>
          </div>
          <div>
            <dt>Timed attempts</dt>
            <dd>{data.attempts.filter((a) => getCase(a.caseId)?.set === set).length}</dd>
          </div>
          <div>
            <dt>Mean time (clean)</dt>
            <dd>{okTimes.length ? fmtMs(mean(okTimes.map((a) => a.durationMs))!) : "—"}</dd>
          </div>
          <div>
            <dt>Mean TPS</dt>
            <dd>{overallTps !== null ? fmtTps(overallTps) : "—"}</dd>
          </div>
          <div>
            <dt>Recognition accuracy</dt>
            <dd>{recAll.length ? fmtPct(recAll.filter((r) => r.correct).length / recAll.length) : "—"}</dd>
          </div>
          <div>
            <dt>Seen in reviewed solves</dt>
            <dd>{fromSolves.length ? `${fromSolves.length} case${fromSolves.length === 1 ? "" : "s"}` : "—"}</dd>
          </div>
        </dl>
        {practised.length === 0 && fromSolves.length === 0 && (
          <p className="muted small">No data yet for {set}. Pick a group to start; your results will show on each case here next time.</p>
        )}
      </div>

      <div className="card">
        <div className="card-head">
          <h2>Choose what to work on</h2>
          <div className="row-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSel(casesOf(set).map((c) => c.id))}>
              Select all
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSel([])} disabled={!selection.length}>
              Select none
            </button>
          </div>
        </div>
        <div className="presets" role="group" aria-label="Quick selections">
          {presets.map((p) => (
            <button
              key={p.label}
              type="button"
              className="chip-btn"
              title={p.title}
              disabled={!p.ids.length}
              onClick={() => setSel(p.ids)}
              data-testid={`preset-${p.label.toLowerCase().replace(/\s+/g, "-")}`}
            >
              {p.label} <span className="muted">{p.ids.length}</span>
            </button>
          ))}
        </div>
        {selection.length > 0 && (
          <div className="bulk-status">
            <span className="muted small">Mark the {selection.length} selected as:</span>
            {(["learning", "finished", "unlearned"] as const).map((s) => (
              <button key={s} type="button" className="btn btn-ghost btn-sm" onClick={() => setStatus(selection, s)}>
                {STATUS_LABEL[s]}
              </button>
            ))}
          </div>
        )}
      </div>

      {groups.map((g) => {
        const ids = g.cases.map((c) => c.caseId);
        const allOn = ids.every((id) => selected.has(id));
        const n = ids.filter((id) => selected.has(id)).length;
        return (
          <section key={g.group.id} className="card group-card" aria-labelledby={`grp-${g.group.id}`}>
            <div className="group-head">
              <div>
                <h2 id={`grp-${g.group.id}`}>
                  {g.group.name} <span className="muted small">{g.casesTotal} cases</span>
                </h2>
                <p className="muted small group-hint">{g.group.hint}</p>
              </div>
              <div className="group-side">
                <p className="group-stats small" data-testid={`group-stats-${g.group.id}`}>
                  {g.attempts ? (
                    <>
                      {g.casesPractised}/{g.casesTotal} practised · {g.meanMs !== null ? `mean ${fmtMs(g.meanMs)}` : "no clean attempts"}
                      {g.tps !== null ? ` · ${fmtTps(g.tps)} TPS` : ""}
                      {g.successRate !== null ? ` · ${fmtPct(g.successRate)} clean` : ""}
                    </>
                  ) : (
                    <span className="muted">Not practised yet</span>
                  )}
                </p>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  aria-pressed={allOn}
                  onClick={() => setSel(allOn ? selection.filter((id) => !ids.includes(id)) : [...selection, ...ids])}
                  data-testid={`group-toggle-${g.group.id}`}
                >
                  {allOn ? "Clear group" : n ? `Select all (${n}/${ids.length})` : "Select group"}
                </button>
              </div>
            </div>
            <ul className="case-grid">
              {g.cases.map((a) => (
                <li key={a.caseId}>
                  <CaseCard c={getCase(a.caseId)!} a={a} on={selected.has(a.caseId)} onToggle={() => toggle(a.caseId)} />
                </li>
              ))}
            </ul>
          </section>
        );
      })}

      <div className="start-bar" role="region" aria-label="Start training">
        <span>
          <strong>{selection.length}</strong> {set} case{selection.length === 1 ? "" : "s"} selected · {mode === "timed" ? "Timed execution" : "Recognition"} · {probability === "realistic" ? "Realistic" : "Balanced"}
          {neutral && ` · ${tops.length === 6 ? "Any colour" : tops.map(capitalise).join(" / ")} on top`}
        </span>
        <button type="button" className="btn btn-primary btn-lg" disabled={!selection.length || (mode === "recognition" && selection.length < 2)} onClick={onStart} data-testid="start-training">
          Start training
        </button>
        {mode === "recognition" && selection.length === 1 && <span className="muted small">Recognition needs at least 2 cases to choose between.</span>}
      </div>
    </>
  );
}

function CaseCard({ c, a, on, onToggle }: { c: TrainingCase; a: CaseAnalysis; on: boolean; onToggle: () => void }) {
  const { data } = useStore();
  const status = statusOf(data, c.id);
  const alg = chosenAlg(data, c);
  return (
    <div className={`case-card-sel ${on ? "is-on" : ""}`}>
      <button type="button" className="case-toggle" aria-pressed={on} onClick={onToggle} data-testid={`case-${c.id}`}>
        <CaseDiagram c={c} size={64} showArrows={c.set === "PLL"} decorative />
        <span className="case-card-body">
          <span className="case-card-title">
            {c.name}
            {c.nickname && <span className="muted small"> {c.nickname}</span>}
            {on && <Icon name="check" size={16} />}
          </span>
          <span className="case-card-meta">
            <Badge tone={STATUS_TONE[status]}>{STATUS_LABEL[status]}</Badge>
            {alg.source !== "main" && <Badge tone="info">{alg.source === "custom" ? "Your algorithm" : "Alternative algorithm"}</Badge>}
          </span>
          <span className="case-card-stats small">
            {a.attempts ? (
              <>
                {a.attempts} timed · {a.meanMs !== null ? fmtMs(a.meanMs) : "no clean"}
                {a.tps !== null ? ` · ${fmtTps(a.tps)} TPS` : ""}
                {a.successRate !== null ? ` · ${fmtPct(a.successRate)} clean` : ""}
              </>
            ) : (
              <span className="muted">No timed attempts</span>
            )}
          </span>
          {(a.recognition.answers > 0 || a.solves.seen > 0) && (
            <span className="case-card-stats small muted">
              {a.recognition.answers > 0 && `Recognised ${a.recognition.correct}/${a.recognition.answers}${a.recognition.meanMs !== null ? ` in ${fmtMs(a.recognition.meanMs)}` : ""}`}
              {a.recognition.answers > 0 && a.solves.seen > 0 && " · "}
              {a.solves.seen > 0 &&
                `In ${a.solves.seen} reviewed solve${a.solves.seen === 1 ? "" : "s"}${a.solves.stageMeanSec !== null ? ` (${c.set} stage ${a.solves.stageMeanSec.toFixed(2)} s)` : ""}`}
            </span>
          )}
        </span>
      </button>
      <a className="case-card-link small" href={hrefFor("algs", { case: c.id })}>
        Algorithm
      </a>
    </div>
  );
}
