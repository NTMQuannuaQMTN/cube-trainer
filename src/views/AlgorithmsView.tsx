import { useMemo, useState } from "react";
import { analyseCase, byAlgorithm, fmtMs, fmtPct, fmtTps } from "../coach/stats";
import { hrefFor, navigate } from "../state/router";
import { chosenAlg, statusOf } from "../state/selectors";
import { useStore } from "../state/store";
import type { LearningStatus } from "../storage/model";
import { algorithmKey, COST, evaluateAlg, metrics, normalizeAlg, tryParse, type Evaluation } from "../training/algorithms";
import { casesByGroup, getCase, getGroup, type CaseSet, type TrainingCase } from "../training/cases";
import { CaseDiagram, CubeIso } from "../ui/CaseDiagram";
import { Badge, Icon, Notice } from "../ui/common";
import { STATUS_LABEL, STATUS_TONE } from "./trainer/ChooseCases";

export function AlgorithmsView({ params }: { params: URLSearchParams }) {
  const caseId = params.get("case");
  const c = caseId ? getCase(caseId) : undefined;
  const set: CaseSet = c?.set ?? (params.get("set") === "OLL" ? "OLL" : "PLL");
  return c ? <CaseDetail c={c} /> : <Library set={set} />;
}

function StatusSelect({ caseId, compact = false }: { caseId: string; compact?: boolean }) {
  const { data, setStatus } = useStore();
  const id = `status-${caseId}`;
  return (
    <span className="inline-field">
      <label htmlFor={id} className={compact ? "visually-hidden" : undefined}>
        Status{compact ? ` of ${getCase(caseId)?.name}` : ""}
      </label>
      <select id={id} value={statusOf(data, caseId)} onChange={(e) => setStatus([caseId], e.target.value as LearningStatus)} data-testid={`status-${caseId}`}>
        {(["unlearned", "learning", "finished"] as const).map((s) => (
          <option key={s} value={s}>
            {STATUS_LABEL[s]}
          </option>
        ))}
      </select>
    </span>
  );
}

function Library({ set }: { set: CaseSet }) {
  const { data } = useStore();
  const groups = casesByGroup(set);
  const counts = { unlearned: 0, learning: 0, finished: 0 };
  for (const g of groups) for (const c of g.cases) counts[statusOf(data, c.id)]++;
  return (
    <section className="view" aria-labelledby="algs-title">
      <header className="view-header">
        <div>
          <h1 id="algs-title">Algorithms</h1>
          <p className="lede">
            Every {set} case, grouped by type. Open a case to pick the algorithm you want to master — or enter your own and have it checked.
          </p>
        </div>
        <div className="seg" role="group" aria-label="Case set">
          {(["PLL", "OLL"] as const).map((s) => (
            <button key={s} type="button" className="seg-btn" aria-pressed={set === s} onClick={() => navigate("algs", { set: s }, true)} data-testid={`algs-set-${s}`}>
              {s} <span className="muted small">{s === "PLL" ? 21 : 57}</span>
            </button>
          ))}
        </div>
      </header>
      <p className="row-meta">
        <Badge tone="success">{counts.finished} finished</Badge>
        <Badge tone="warning">{counts.learning} learning</Badge>
        <Badge tone="neutral">{counts.unlearned} unlearned</Badge>
        <a className="small" href={hrefFor("train", { set })}>
          Train these →
        </a>
      </p>
      {groups.map(({ group, cases }) => (
        <section key={group.id} className="card group-card" aria-labelledby={`lib-${group.id}`}>
          <div className="group-head">
            <div>
              <h2 id={`lib-${group.id}`}>
                {group.name} <span className="muted small">{cases.length} cases</span>
              </h2>
              <p className="muted small group-hint">{group.hint}</p>
            </div>
          </div>
          <ul className="alg-grid">
            {cases.map((c) => {
              const alg = chosenAlg(data, c);
              return (
                <li key={c.id} className="alg-card">
                  <a className="alg-card-main" href={hrefFor("algs", { case: c.id })} data-testid={`alg-card-${c.id}`}>
                    <CaseDiagram c={c} size={96} decorative />
                    <span className="alg-card-title">
                      {c.name}
                      {c.nickname && <span className="muted small"> {c.nickname}</span>}
                    </span>
                  </a>
                  <code className="alg alg-sm">{alg.alg}</code>
                  <div className="alg-card-foot">
                    <StatusSelect caseId={c.id} compact />
                    <span className="muted small">{c.probabilityLabel}</span>
                    {alg.source !== "main" && <Badge tone="info">{alg.source === "custom" ? "Yours" : "Alt"}</Badge>}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </section>
  );
}

function MetricLine({ alg }: { alg: string }) {
  const m = metrics(alg);
  return (
    <span className="metric-line small">
      {m.stm} STM · {m.htm} HTM · {m.qtm} QTM{m.rotations ? ` · ${m.rotations} rotation${m.rotations === 1 ? "" : "s"}` : ""} · est. cost {m.cost}
    </span>
  );
}

function CaseDetail({ c }: { c: TrainingCase }) {
  const { data, setAlgChoice, addCustomAlg, removeCustomAlg } = useStore();
  const [draft, setDraft] = useState("");
  const [result, setResult] = useState<{ alg: string; evaluation: Evaluation } | { error: string } | null>(null);
  const chosen = chosenAlg(data, c);
  const custom = data.customAlgs[c.id] ?? [];
  const analysis = useMemo(() => analyseCase(c.id, data), [c.id, data]);
  const perAlg = useMemo(() => new Map(byAlgorithm(c.id, data.attempts).map((x) => [x.algorithmId, x])), [c.id, data.attempts]);
  const group = getGroup(c.group);

  const use = (alg: string, source: "main" | "alternative" | "custom") =>
    setAlgChoice(c.id, source === "main" && alg === c.algs[0] ? null : { alg, source });

  const check = () => {
    const parsed = tryParse(draft);
    if (!parsed.ok) {
      setResult({ error: parsed.message });
      return;
    }
    const alg = normalizeAlg(draft);
    setResult({ alg, evaluation: evaluateAlg(c, alg) });
  };

  const rows: { alg: string; source: "main" | "alternative" | "custom"; label: string }[] = [
    ...c.algs.map((alg, i) => ({ alg, source: i === 0 ? ("main" as const) : ("alternative" as const), label: i === 0 ? "Main" : "Alternative" })),
    ...custom.map((alg) => ({ alg, source: "custom" as const, label: "Yours" })),
  ];

  return (
    <section className="view" aria-labelledby="case-title">
      <p>
        <a href={hrefFor("algs", { set: c.set })} data-testid="back-to-library">
          ← All {c.set} cases
        </a>
      </p>
      <div className="detail-layout">
        <div className="card detail-hero">
          <div className="detail-diagrams">
            <CaseDiagram c={c} size={190} />
            {c.set === "PLL" && <CubeIso state={c.state} size={170} label={`${c.name} in 3D, as you'd hold the cube to recognise it from the front and right.`} />}
          </div>
          <h1 id="case-title" className="case-name">
            {c.name}
            {c.nickname && <span className="muted small"> {c.nickname}</span>}
          </h1>
          <p className="row-meta">
            <Badge tone="neutral">{group?.name}</Badge>
            <Badge tone="neutral">Probability {c.probabilityLabel}</Badge>
            <Badge tone={STATUS_TONE[statusOf(data, c.id)]}>{STATUS_LABEL[statusOf(data, c.id)]}</Badge>
          </p>
          <p className="muted small">{group?.hint}</p>
          <div className="row-actions">
            <StatusSelect caseId={c.id} />
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => navigate("train", { set: c.set, cases: c.id, go: "1" })}
              data-testid="practise-case"
            >
              <Icon name="clock" /> Practise this case
            </button>
          </div>
          <h2 className="small-title">Your record</h2>
          <dl className="kpis kpis-sm">
            <div>
              <dt>Timed attempts</dt>
              <dd>{analysis.attempts}</dd>
            </div>
            <div>
              <dt>Mean (clean)</dt>
              <dd>{analysis.meanMs !== null ? fmtMs(analysis.meanMs) : "—"}</dd>
            </div>
            <div>
              <dt>TPS</dt>
              <dd>{analysis.tps !== null ? fmtTps(analysis.tps) : "—"}</dd>
            </div>
            <div>
              <dt>Clean rate</dt>
              <dd>{analysis.successRate !== null ? fmtPct(analysis.successRate) : "—"}</dd>
            </div>
            <div>
              <dt>Recognised</dt>
              <dd>{analysis.recognition.answers ? `${analysis.recognition.correct}/${analysis.recognition.answers}` : "—"}</dd>
            </div>
            <div>
              <dt>In your solves</dt>
              <dd>{analysis.solves.seen || "—"}</dd>
            </div>
          </dl>
        </div>

        <div className="detail-side">
          <div className="card">
            <h2>Algorithm to master</h2>
            <p className="muted small">The one you pick is shown as the hint in the trainer and used for TPS. Times are kept per algorithm, so you can compare.</p>
            <ul className="plain-list" data-testid="alg-options">
              {rows.map((r) => {
                const using = algorithmKey(r.alg) === algorithmKey(chosen.alg);
                const measured = perAlg.get(algorithmKey(r.alg));
                return (
                  <li key={`${r.source}-${r.alg}`} className={`alg-option ${using ? "is-using" : ""}`}>
                    <div className="alg-option-head">
                      <Badge tone={r.source === "custom" ? "info" : "neutral"}>{r.label}</Badge>
                      {using ? (
                        <Badge tone="selected">Using</Badge>
                      ) : (
                        <button type="button" className="btn btn-secondary btn-sm" onClick={() => use(r.alg, r.source)} data-testid="use-alg">
                          Use this
                        </button>
                      )}
                      {r.source === "custom" && (
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => removeCustomAlg(c.id, r.alg)} aria-label={`Remove your algorithm ${r.alg}`}>
                          <Icon name="trash" size={16} /> Remove
                        </button>
                      )}
                    </div>
                    <code className="alg">{r.alg}</code>
                    <MetricLine alg={r.alg} />
                    {measured && (
                      <span className="small measured">
                        Your drills: {measured.attempts} attempt{measured.attempts === 1 ? "" : "s"}
                        {measured.meanMs !== null ? ` · mean ${fmtMs(measured.meanMs)}` : ""}
                        {measured.tps !== null ? ` · ${fmtTps(measured.tps)} TPS` : ""} · {fmtPct(measured.successRate)} clean
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="card" aria-labelledby="own-alg-title">
            <h2 id="own-alg-title">Use your own algorithm</h2>
            <p className="muted small">
              Enter it in standard notation. It's checked on this device: a cube simulation confirms it solves {c.name}, and a simple move-cost model compares it with the main
              algorithm.
            </p>
            <form
              className="own-alg-form"
              onSubmit={(e) => {
                e.preventDefault();
                check();
              }}
            >
              <label htmlFor="own-alg" className="visually-hidden">
                Your algorithm for {c.name}
              </label>
              <input
                id="own-alg"
                type="text"
                value={draft}
                spellCheck={false}
                autoComplete="off"
                placeholder="e.g. R U R' U' …"
                onChange={(e) => {
                  setDraft(e.target.value);
                  setResult(null);
                }}
                data-testid="own-alg-input"
              />
              <button type="submit" className="btn btn-primary" data-testid="own-alg-check">
                Check
              </button>
            </form>
            {result && "error" in result && (
              <Notice tone="warning" title="Couldn't read that" role="alert">
                {result.error}
              </Notice>
            )}
            {result && "evaluation" in result && (
              <EvaluationResult
                c={c}
                alg={result.alg}
                ev={result.evaluation}
                saved={custom.includes(result.alg)}
                onSave={(andUse) => {
                  if (!result.evaluation.sameAs) addCustomAlg(c.id, result.alg);
                  if (andUse) use(result.evaluation.sameAs ?? result.alg, result.evaluation.sameAs ? (result.evaluation.sameAs === c.algs[0] ? "main" : "alternative") : "custom");
                }}
              />
            )}
            <details className="how small">
              <summary>How the check works</summary>
              <p>
                <strong>Does it solve the case?</strong> The app applies your moves to {c.name} in its cube engine (tested against cubing.js) and checks the result:{" "}
                {c.set === "OLL" ? "first two layers intact and the whole top oriented." : "cube solved, allowing a final turn of the top layer."} It also tries starting
                from the other three angles, in case your algorithm assumes a different one.
              </p>
              <p>
                <strong>Is it good?</strong> It counts moves in several metrics and adds up a rough execution cost: R, U = 1; L = {COST.L}; F, D, M = {COST.F}; B, S, E ={" "}
                {COST.B}; rotations {COST.y}; double turns ×1.45 (U2 ×1.25). These weights are rules of thumb, not measurements, and say nothing about your hands — the real
                test is timing both algorithms in the trainer; your results per algorithm appear above.
              </p>
              <p>No AI model and no network are involved.</p>
            </details>
          </div>
        </div>
      </div>
    </section>
  );
}

function EvaluationResult({ c, alg, ev, saved, onSave }: { c: TrainingCase; alg: string; ev: Evaluation; saved: boolean; onSave: (andUse: boolean) => void }) {
  if (!ev.check.solves) {
    return (
      <div className="eval eval-bad" role="status" data-testid="eval-result" data-verdict="invalid">
        <p>
          <Badge tone="mistake">Doesn't solve {c.name}</Badge>
        </p>
        <p>{ev.check.problem}</p>
        <code className="alg alg-sm">{alg}</code>
      </div>
    );
  }
  const tone = ev.verdict === "faster" ? "success" : ev.verdict === "slower" ? "warning" : "info";
  const words = { faster: "Likely quicker to execute than the main algorithm", similar: "About as quick to execute as the main algorithm", slower: "Likely slower to execute than the main algorithm" };
  return (
    <div className="eval eval-ok" role="status" data-testid="eval-result" data-verdict={ev.verdict ?? ""}>
      <p className="row-meta">
        <Badge tone="success">Solves {c.name}</Badge>
        <Badge tone={tone}>{words[ev.verdict!]}</Badge>
      </p>
      <code className="alg alg-sm">{alg}</code>
      {ev.sameAs && <p className="small">This is the same as an algorithm already listed ({ev.sameAs === c.algs[0] ? "main" : "alternative"}), apart from spelling or adjustment turns.</p>}
      <ul className="small eval-points">
        {ev.points.map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ul>
      <p className="muted small">An estimate from move counts — your timed attempts with each algorithm are the real comparison.</p>
      <div className="row-actions">
        <button type="button" className="btn btn-primary btn-sm" onClick={() => onSave(true)} data-testid="own-alg-use">
          {ev.sameAs ? "Use it" : "Save and use it"}
        </button>
        {!ev.sameAs && !saved && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => onSave(false)}>
            Save without using
          </button>
        )}
        {saved && <Badge tone="neutral">Saved</Badge>}
      </div>
    </div>
  );
}
