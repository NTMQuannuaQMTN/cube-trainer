import { useMemo, useState } from "react";
import { analyseByColor, analyseSet, fmtMs, fmtPct, fmtTps, mean, type CaseAnalysis, type ColorAnalysis, type GroupAnalysis } from "../coach/stats";
import { capitalise, COLOR_HEX } from "../cube/colors";
import { hrefFor, navigate } from "../state/router";
import { useStore } from "../state/store";
import { getCase, type CaseSet } from "../training/cases";
import { Badge } from "../ui/common";

/**
 * Analysis of training results, grouped by case type: time, TPS, clean rate,
 * trend, recognition and reviewed-solve data. Everything is computed from
 * records in this browser.
 */
export function StatsView({ params }: { params: URLSearchParams }) {
  const { data } = useStore();
  const set: CaseSet = params.get("set") === "OLL" ? "OLL" : "PLL";
  const groups = useMemo(
    () => analyseSet(set, { attempts: data.attempts, recognition: data.recognition, reviews: data.reviews }),
    [set, data.attempts, data.recognition, data.reviews],
  );
  const cases = groups.flatMap((g) => g.cases);
  const practised = cases.filter((c) => c.attempts > 0);
  const setAttempts = data.attempts.filter((a) => getCase(a.caseId)?.set === set);
  const ok = setAttempts.filter((a) => a.status === "success");
  const rec = data.recognition.filter((r) => getCase(r.caseId)?.set === set);
  const tpsAll = mean(ok.map((a) => a.moves / (a.durationMs / 1000)));

  const train = (ids: string[]) => navigate("train", { set, cases: ids.join(","), go: "1" });
  const withMean = practised.filter((c) => c.meanMs !== null);
  const scaleMaxMs = Math.max(0, ...groups.flatMap((g) => g.cases.map((c) => c.meanMs ?? 0)));
  const highlights = [
    { title: "Slowest cases", note: "highest mean time (clean attempts)", list: [...withMean].sort((a, b) => b.meanMs! - a.meanMs!).slice(0, 3), value: (c: CaseAnalysis) => fmtMs(c.meanMs!) },
    {
      title: "Lowest TPS",
      note: "algorithm moves ÷ time",
      list: [...practised].filter((c) => c.tps !== null).sort((a, b) => a.tps! - b.tps!).slice(0, 3),
      value: (c: CaseAnalysis) => `${fmtTps(c.tps!)} TPS`,
    },
    {
      title: "Least reliable",
      note: "lowest share of clean attempts",
      list: [...practised].filter((c) => c.mistakes > 0).sort((a, b) => a.successRate! - b.successRate!).slice(0, 3),
      value: (c: CaseAnalysis) => `${fmtPct(c.successRate!)} clean`,
    },
    {
      title: "Hardest to recognise",
      note: "recognition drill accuracy",
      list: [...cases]
        .filter((c) => c.recognition.answers > 0 && c.recognition.correct < c.recognition.answers)
        .sort((a, b) => a.recognition.correct / a.recognition.answers - b.recognition.correct / b.recognition.answers)
        .slice(0, 3),
      value: (c: CaseAnalysis) => `${c.recognition.correct}/${c.recognition.answers} right`,
    },
  ];

  return (
    <section className="view" aria-labelledby="stats-title">
      <header className="view-header">
        <div>
          <h1 id="stats-title">Stats</h1>
          <p className="lede">Your {set} training, grouped by case type. Times and TPS come from clean (successful) attempts; recognition from the recognition drill.</p>
        </div>
        <div className="seg" role="group" aria-label="Case set">
          {(["PLL", "OLL"] as const).map((s) => (
            <button key={s} type="button" className="seg-btn" aria-pressed={set === s} onClick={() => navigate("stats", { set: s }, true)} data-testid={`stats-set-${s}`}>
              {s}
            </button>
          ))}
        </div>
      </header>

      <div className="card">
        <dl className="kpis" data-testid="stats-kpis">
          <div>
            <dt>Cases practised</dt>
            <dd>
              {practised.length}/{cases.length}
            </dd>
          </div>
          <div>
            <dt>Timed attempts</dt>
            <dd>{setAttempts.length}</dd>
          </div>
          <div>
            <dt>Clean rate</dt>
            <dd>{setAttempts.length ? fmtPct(ok.length / setAttempts.length) : "—"}</dd>
          </div>
          <div>
            <dt>Mean time</dt>
            <dd>{ok.length ? fmtMs(mean(ok.map((a) => a.durationMs))!) : "—"}</dd>
          </div>
          <div>
            <dt>Mean TPS</dt>
            <dd>{tpsAll !== null ? fmtTps(tpsAll) : "—"}</dd>
          </div>
          <div>
            <dt>Recognition</dt>
            <dd>{rec.length ? `${fmtPct(rec.filter((r) => r.correct).length / rec.length)} right` : "—"}</dd>
          </div>
        </dl>
        <p className="muted small">
          TPS (turns per second) = moves in the algorithm you used (slice turn metric, rotations not counted) ÷ your time. Drill time includes recognising the case and
          any adjustment turns, so this is effective TPS, a little below pure execution speed.
        </p>
      </div>

      {setAttempts.length === 0 && rec.length === 0 ? (
        <div className="card">
          <h2>No {set} training yet</h2>
          <p className="muted">Results appear here after your first timed attempts or recognition answers.</p>
          <a className="btn btn-primary" href={hrefFor("train", { set })}>
            Choose cases to train
          </a>
        </div>
      ) : (
        <>
          <div className="highlights">
            {highlights.map((h) => (
              <div key={h.title} className="card highlight" data-testid={`highlight-${h.title.toLowerCase().replace(/\s+/g, "-")}`}>
                <h2>{h.title}</h2>
                <p className="muted small">{h.note}</p>
                {h.list.length ? (
                  <>
                    <ol className="plain-list hl-list">
                      {h.list.map((c) => (
                        <li key={c.caseId}>
                          <a href={hrefFor("algs", { case: c.caseId })}>{getCase(c.caseId)!.name}</a>
                          <span className="mono">{h.value(c)}</span>
                        </li>
                      ))}
                    </ol>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => train(h.list.map((c) => c.caseId))}>
                      Train these
                    </button>
                  </>
                ) : (
                  <p className="muted small">Not enough data yet.</p>
                )}
              </div>
            ))}
          </div>

          <ColorCard set={set} colors={analyseByColor(set, data)} />

          <div className="card">
            <h2>By group</h2>
            <div className="table-scroll">
              <table className="stats-table" data-testid="group-table">
                <thead>
                  <tr>
                    <th scope="col">Group</th>
                    <th scope="col">Practised</th>
                    <th scope="col">Attempts</th>
                    <th scope="col">Clean</th>
                    <th scope="col">Mean</th>
                    <th scope="col">TPS</th>
                    <th scope="col">Recognition</th>
                    <th scope="col">Slowest case</th>
                  </tr>
                </thead>
                <tbody>
                  {groups.map((g) => (
                    <tr key={g.group.id}>
                      <th scope="row">{g.group.name}</th>
                      <td>
                        {g.casesPractised}/{g.casesTotal}
                      </td>
                      <td>{g.attempts || "—"}</td>
                      <td>{g.successRate !== null ? fmtPct(g.successRate) : "—"}</td>
                      <td className="mono">{g.meanMs !== null ? fmtMs(g.meanMs) : "—"}</td>
                      <td className="mono">{g.tps !== null ? fmtTps(g.tps) : "—"}</td>
                      <td className="mono">{g.recognitionMeanMs !== null ? fmtMs(g.recognitionMeanMs) : "—"}</td>
                      <td>{g.slowest ? getCase(g.slowest.caseId)!.name : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {groups
            .filter((g) => g.attempts > 0 || g.cases.some((c) => c.recognition.answers > 0))
            .map((g) => (
              <GroupDetail key={g.group.id} g={g} scaleMaxMs={scaleMaxMs} onTrain={train} />
            ))}
        </>
      )}
    </section>
  );
}

/**
 * Results by the colour on top (colour neutrality). Shown once any record
 * exists; records from before colour neutrality count as yellow on top.
 */
/** Smaller differences in mean recognition time aren't called out. */
const MEANINGFUL_GAP_MS = 100;

function ColorCard({ set, colors }: { set: CaseSet; colors: ColorAnalysis[] }) {
  if (!colors.length) return null;
  const rec = colors.filter((c) => c.recognitionMs !== null);
  const slowest = rec.length > 1 ? [...rec].sort((a, b) => b.recognitionMs! - a.recognitionMs!)[0]! : null;
  const fastest = rec.length > 1 ? [...rec].sort((a, b) => a.recognitionMs! - b.recognitionMs!)[0]! : null;
  const gapMs = slowest && fastest ? slowest.recognitionMs! - fastest.recognitionMs! : 0;
  return (
    <div className="card" data-testid="color-table">
      <div className="card-head">
        <h2>By top colour</h2>
        <a className="btn btn-ghost btn-sm" href={hrefFor("train", { set, mode: "recognition", top: colors.map((c) => c.color).join(",") })}>
          Practise colour neutral
        </a>
      </div>
      <p className="muted small">
        {slowest && fastest
          ? gapMs >= MEANINGFUL_GAP_MS
            ? `Recognition is slowest with ${slowest.color} on top (${fmtMs(slowest.recognitionMs!)}) and fastest with ${fastest.color} (${fmtMs(fastest.recognitionMs!)}).`
            : "Recognition times are similar across these top colours."
          : "Choose top colours in the trainer to practise colour neutral; results for each colour show here."}{" "}
        Records from before colour choice was available count as yellow on top.
      </p>
      <div className="table-scroll">
        <table className="stats-table color-table">
          <thead>
            <tr>
              <th scope="col">Top colour</th>
              <th scope="col">Recognised</th>
              <th scope="col">Accuracy</th>
              <th scope="col">Mean correct answer</th>
              <th scope="col">Timed attempts</th>
              <th scope="col">Mean (clean)</th>
              <th scope="col">TPS</th>
              <th scope="col">
                <span className="visually-hidden">Practise</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {colors.map((c) => (
              <tr key={c.color}>
                <th scope="row">
                  <span className="swatch swatch-sm" style={{ background: COLOR_HEX[c.color] }} aria-hidden="true" />
                  {capitalise(c.color)}
                </th>
                <td className="mono">{c.answers ? `${c.correct}/${c.answers}` : "—"}</td>
                <td className="mono">{c.accuracy !== null ? fmtPct(c.accuracy) : "—"}</td>
                <td className="mono">{c.recognitionMs !== null ? fmtMs(c.recognitionMs) : "—"}</td>
                <td className="mono">{c.attempts || "—"}</td>
                <td className="mono">{c.meanMs !== null ? fmtMs(c.meanMs) : "—"}</td>
                <td className="mono">{c.tps !== null ? fmtTps(c.tps) : "—"}</td>
                <td>
                  <a href={hrefFor("train", { set, mode: "recognition", top: c.color })} className="small">
                    Practise {c.color}
                  </a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/**
 * One group: a bar chart of mean time per case (one series) plus a full table view.
 * All group charts share one time scale (`scaleMaxMs`) so bars compare across groups.
 */
function GroupDetail({ g, scaleMaxMs, onTrain }: { g: GroupAnalysis; scaleMaxMs: number; onTrain: (ids: string[]) => void }) {
  const [showTable, setShowTable] = useState(false);
  const measured = g.cases.filter((c) => c.meanMs !== null);
  const max = Math.max(scaleMaxMs, 1);
  const tick = max > 4000 ? 2000 : 1000;
  // Round the axis up to a whole tick and label both ends.
  const axisMax = Math.ceil(max / tick) * tick;
  const ticks = Array.from({ length: axisMax / tick + 1 }, (_, i) => i * tick);
  return (
    <section className="card" aria-labelledby={`gd-${g.group.id}`}>
      <div className="card-head">
        <h2 id={`gd-${g.group.id}`}>{g.group.name}</h2>
        <div className="row-actions">
          <button type="button" className="btn btn-ghost btn-sm" aria-expanded={showTable} onClick={() => setShowTable((v) => !v)}>
            {showTable ? "Show chart" : "Show as table"}
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => onTrain(g.cases.map((c) => c.caseId))}>
            Train this group
          </button>
        </div>
      </div>
      {!showTable ? (
        measured.length ? (
          <figure className="bar-chart" aria-label={`Mean clean time per case in ${g.group.name}`}>
            <figcaption className="muted small">Mean time per case (clean attempts). Hover or focus a bar for details.</figcaption>
            <div className="bars">
              {g.cases.map((c) => {
                const tc = getCase(c.caseId)!;
                return (
                  <div key={c.caseId} className="bar-row">
                    <span className="bar-label">{tc.short}</span>
                    <div className="bar-track">
                      {ticks.map((t) => (
                        <span key={t} className="bar-grid" style={{ left: `${(t / axisMax) * 100}%` }} aria-hidden="true" />
                      ))}
                      {c.meanMs !== null ? (
                        <div
                          className="bar"
                          style={{ width: `${(c.meanMs / axisMax) * 100}%` }}
                          tabIndex={0}
                          aria-label={`${tc.name}: mean ${fmtMs(c.meanMs)}, ${c.attempts} attempts${c.tps !== null ? `, ${fmtTps(c.tps)} TPS` : ""}${c.successRate !== null ? `, ${fmtPct(c.successRate)} clean` : ""}`}
                        >
                          <span className="bar-tip" role="tooltip">
                            <strong>{tc.name}</strong>
                            <span>Mean {fmtMs(c.meanMs)}</span>
                            {c.ao5Ms !== null && <span>Ao5 {fmtMs(c.ao5Ms)}</span>}
                            {c.tps !== null && <span>{fmtTps(c.tps)} TPS (best {fmtTps(c.bestTps!)})</span>}
                            <span>
                              {c.attempts} attempts · {fmtPct(c.successRate!)} clean
                            </span>
                          </span>
                        </div>
                      ) : null}
                      <span className="bar-value mono" style={{ left: c.meanMs !== null ? `calc(${(c.meanMs / axisMax) * 100}% + 6px)` : "0" }}>
                        {c.meanMs !== null ? fmtMs(c.meanMs) : <span className="muted">not practised</span>}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="bar-axis" aria-hidden="true">
              <span className="bar-label" />
              <div className="bar-axis-track">
                {ticks.map((t) => (
                  <span key={t} style={{ left: `${(t / axisMax) * 100}%` }}>
                    {t / 1000}s
                  </span>
                ))}
              </div>
            </div>
          </figure>
        ) : (
          <p className="muted small">No clean timed attempts in this group yet.</p>
        )
      ) : null}
      {showTable && <CaseTable cases={g.cases} />}
    </section>
  );
}

function CaseTable({ cases }: { cases: CaseAnalysis[] }) {
  const t = (ms: number | null) => (ms !== null ? fmtMs(ms) : "—");
  return (
    <div className="table-scroll">
      <table className="stats-table" data-testid="case-table">
        <thead>
          <tr>
            <th scope="col">Case</th>
            <th scope="col">Attempts</th>
            <th scope="col">Clean</th>
            <th scope="col">Best</th>
            <th scope="col">Mean</th>
            <th scope="col">Ao5</th>
            <th scope="col">Ao12</th>
            <th scope="col">TPS</th>
            <th scope="col">Best TPS</th>
            <th scope="col">Trend</th>
            <th scope="col">Recognition</th>
            <th scope="col">In solves</th>
          </tr>
        </thead>
        <tbody>
          {cases.map((c) => (
            <tr key={c.caseId}>
              <th scope="row">
                <a href={hrefFor("algs", { case: c.caseId })}>{getCase(c.caseId)!.name}</a>
              </th>
              <td>{c.attempts || "—"}</td>
              <td>{c.successRate !== null ? fmtPct(c.successRate) : "—"}</td>
              <td className="mono">{t(c.bestMs)}</td>
              <td className="mono">{t(c.meanMs)}</td>
              <td className="mono">{t(c.ao5Ms)}</td>
              <td className="mono">{t(c.ao12Ms)}</td>
              <td className="mono">{c.tps !== null ? fmtTps(c.tps) : "—"}</td>
              <td className="mono">{c.bestTps !== null ? fmtTps(c.bestTps) : "—"}</td>
              <td>
                {c.trendPct === null ? (
                  <span className="muted small">needs 10</span>
                ) : c.trendPct <= -3 ? (
                  <Badge tone="success">{Math.abs(c.trendPct)}% faster</Badge>
                ) : c.trendPct >= 3 ? (
                  <Badge tone="warning">+{c.trendPct}% slower</Badge>
                ) : (
                  <Badge tone="neutral">steady</Badge>
                )}
              </td>
              <td className="mono">
                {c.recognition.answers ? `${c.recognition.correct}/${c.recognition.answers}${c.recognition.meanMs !== null ? ` · ${fmtMs(c.recognition.meanMs)}` : ""}` : "—"}
              </td>
              <td>{c.solves.seen ? `${c.solves.seen}${c.solves.stageMeanSec !== null ? ` · ${c.solves.stageMeanSec.toFixed(2)} s` : ""}` : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted small">
        Ao5/Ao12: average of your last 5/12 clean attempts with the best and worst removed. Trend: mean of the last 5 clean attempts vs the 5 before (−3% to +3% counts as
        steady). “In solves”: how often you marked this case in a reviewed solve, and the mean stage time there (includes recognition and adjustments).
      </p>
    </div>
  );
}
