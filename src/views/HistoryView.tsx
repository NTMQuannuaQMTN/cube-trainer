import { useMemo, useRef } from "react";
import { recommend } from "../coach/rules";
import { caseStats, fmtMs } from "../coach/stats";
import { computeBreakdown, formatDuration } from "../review/markers";
import { navigate } from "../state/router";
import { useStore } from "../state/store";
import { useAttachedVideo } from "../state/video";
import { getCase, labelText } from "../training/cases";
import { Badge, fmtDate, Icon, Notice } from "../ui/common";

export function HistoryView() {
  const { data, mode, exitDemo, enterDemo, resetAll } = useStore();
  const { detach } = useAttachedVideo();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const stats = useMemo(() => caseStats(data.attempts).sort((a, b) => a.caseId.localeCompare(b.caseId)), [data.attempts]);
  const reminder = useMemo(
    () => recommend(data.reviews, data.attempts).recommendations.find((r) => r.ruleId === "record-another-solve"),
    [data.reviews, data.attempts],
  );
  const sessions = [...data.sessions].sort((a, b) => b.startedAt - a.startedAt);
  const reviews = [...data.reviews].sort((a, b) => b.createdAt - a.createdAt);

  return (
    <section className="view" aria-labelledby="history-title">
      <header className="view-header">
        <div>
          <h1 id="history-title">Session history</h1>
          <p className="lede">Everything here is stored in this browser only.</p>
        </div>
      </header>

      {reminder && (
        <Notice tone="info" title="Time to record another full solve?">
          {reminder.observations[0]?.text} A fresh solve review shows the whole picture — drill times alone can't.{" "}
          <button type="button" className="link-btn" onClick={() => navigate("review", { new: "1" })}>
            Review a solve
          </button>
        </Notice>
      )}

      <div className="card">
        <div className="card-head">
          <h2>Per-case drill statistics</h2>
          <Badge tone="neutral">All sessions</Badge>
        </div>
        {stats.length === 0 ? (
          <p className="muted">No drill attempts yet.</p>
        ) : (
          <div className="table-scroll">
            <table className="stats-table" data-testid="history-stats">
              <caption className="muted small">
                Drill timer only. Times use successful attempts of the same case and algorithm; mistakes are counted but not timed. Not comparable with PLL stage times from a solve review.
              </caption>
              <thead>
                <tr>
                  <th scope="col">Case</th>
                  <th scope="col">Algorithm</th>
                  <th scope="col">Attempts</th>
                  <th scope="col">Successful</th>
                  <th scope="col">Mistakes</th>
                  <th scope="col">Best</th>
                  <th scope="col">Median</th>
                  <th scope="col">Mean of last 5</th>
                </tr>
              </thead>
              <tbody>
                {stats.map((s) => (
                  <tr key={`${s.caseId}-${s.algorithmId}`}>
                    <th scope="row">{getCase(s.caseId)?.name ?? s.caseId}</th>
                    <td className="mono small">{s.algorithmId}</td>
                    <td>{s.total}</td>
                    <td>{s.successes}</td>
                    <td>{s.mistakes}</td>
                    <td className="mono">{s.bestMs !== null ? fmtMs(s.bestMs) : "—"}</td>
                    <td className="mono">{s.medianMs !== null ? fmtMs(s.medianMs) : "—"}</td>
                    <td className="mono">{s.meanOfLast5Ms !== null ? fmtMs(s.meanOfLast5Ms) : <span className="muted">needs 5</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="grid-2">
        <div className="card">
          <h2>Practice sessions</h2>
          {sessions.length === 0 ? (
            <p className="muted">No sessions yet.</p>
          ) : (
            <ul className="plain-list" data-testid="session-history">
              {sessions.map((s) => {
                const list = data.attempts.filter((a) => a.sessionId === s.id);
                const ok = list.filter((a) => a.status === "success").length;
                const recs = data.recognition.filter((r) => r.sessionId === s.id);
                if (s.mode === "recognition") {
                  const right = recs.filter((r) => r.correct).length;
                  return (
                    <li key={s.id} className="list-row">
                      <details>
                        <summary>
                          <span className="row-title">{fmtDate(s.startedAt)}</span> <span className="muted small">recognition drill</span>
                          <span className="row-meta">
                            <Badge tone="neutral">{recs.length} answer{recs.length === 1 ? "" : "s"}</Badge>
                            <Badge tone="success">{right} correct</Badge>
                            <Badge tone="mistake">{recs.length - right} wrong</Badge>
                            {s.id === data.activeSessionId && <Badge tone="selected">Current</Badge>}
                          </span>
                        </summary>
                        <ol className="attempt-list">
                          {recs.map((r) => (
                            <li key={r.id}>
                              <span>
                                {getCase(r.caseId)?.name ?? r.caseId}
                                {!r.correct && <span className="muted small"> — answered {getCase(r.answerId)?.name ?? r.answerId}</span>}
                              </span>
                              <span className="mono">{fmtMs(r.durationMs)}</span>
                              {r.correct ? <Badge tone="success">Correct</Badge> : <Badge tone="mistake">Wrong</Badge>}
                            </li>
                          ))}
                        </ol>
                      </details>
                    </li>
                  );
                }
                return (
                  <li key={s.id} className="list-row">
                    <details>
                      <summary>
                        <span className="row-title">{fmtDate(s.startedAt)}</span>{" "}
                        <span className="muted small">{s.origin.kind === "recommendation" ? "from a suggested next step" : "manual practice"}</span>
                        <span className="row-meta">
                          <Badge tone="neutral">{list.length} attempt{list.length === 1 ? "" : "s"}</Badge>
                          <Badge tone="success">{ok} successful</Badge>
                          <Badge tone="mistake">{list.length - ok} mistake{list.length - ok === 1 ? "" : "s"}</Badge>
                          {s.id === data.activeSessionId && <Badge tone="selected">Current</Badge>}
                        </span>
                      </summary>
                      {list.length > 0 ? (
                        <ol className="attempt-list">
                          {list.map((a) => (
                            <li key={a.id}>
                              <span>{getCase(a.caseId)?.name ?? a.caseId}</span>
                              <span className="mono">{fmtMs(a.durationMs)}</span>
                              {a.status === "success" ? <Badge tone="success">Successful</Badge> : <Badge tone="mistake">Mistake</Badge>}
                            </li>
                          ))}
                        </ol>
                      ) : (
                        <p className="muted small">No attempts in this session.</p>
                      )}
                    </details>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="card">
          <h2>Solve reviews</h2>
          {reviews.length === 0 ? (
            <p className="muted">No solve reviews yet.</p>
          ) : (
            <ul className="plain-list">
              {reviews.map((r) => {
                const b = computeBreakdown(r.markers, r.skips);
                return (
                  <li key={r.id} className="list-row">
                    <div>
                      <div className="row-title">
                        {r.sample ? "Sample solve" : (r.video?.name ?? "Solve")} <span className="muted small">· {fmtDate(r.createdAt)}</span>
                      </div>
                      <div className="row-meta">
                        {r.sample && <Badge tone="info">Sample — no video</Badge>}
                        {b.complete ? (
                          <span className="small">
                            Total {formatDuration(b.total.value!)} · Cross {formatDuration(b.cross.value!)} · F2L {formatDuration(b.f2l.value!)} · OLL {b.oll.status === "skipped" ? "skip" : formatDuration(b.oll.value!)} · PLL {b.pll.status === "skipped" ? "skip" : formatDuration(b.pll.value!)}
                          </span>
                        ) : (
                          <Badge tone="warning">Incomplete</Badge>
                        )}
                        <Badge tone="neutral">OLL: {labelText(r.oll, "OLL")}</Badge>
                        <Badge tone="neutral">PLL: {labelText(r.pll, "PLL")}</Badge>
                      </div>
                    </div>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => navigate("review", { id: r.id })}>
                      Open
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="muted small">Solve-review times are manually marked estimates.</p>
        </div>
      </div>

      <div className="card danger-zone">
        <h2>Local data</h2>
        <p>
          {mode === "demo"
            ? "You're viewing demo data, which is stored separately from your own records."
            : "Your reviews and attempts are saved in this browser's local storage. Videos are never stored."}
        </p>
        <div className="row-actions">
          {mode === "demo" ? (
            <button type="button" className="btn btn-secondary" onClick={exitDemo}>
              Exit demo
            </button>
          ) : (
            <button type="button" className="btn btn-secondary" onClick={enterDemo}>
              Try demo data
            </button>
          )}
          <button type="button" className="btn btn-danger" onClick={() => dialogRef.current?.showModal()} data-testid="reset-open">
            <Icon name="trash" /> Reset local data…
          </button>
        </div>
      </div>

      <dialog ref={dialogRef} className="dialog" aria-labelledby="reset-title">
        <form method="dialog">
          <h2 id="reset-title">Reset all local data?</h2>
          <p>This deletes every saved review, session and attempt — your own and the demo data — from this browser. It can't be undone. Your video files are not affected.</p>
          <div className="row-actions">
            <button value="cancel" className="btn btn-secondary" autoFocus>
              Cancel
            </button>
            <button
              value="confirm"
              className="btn btn-danger"
              onClick={() => {
                detach();
                resetAll();
                navigate("review", undefined, true);
              }}
              data-testid="reset-confirm"
            >
              Delete everything
            </button>
          </div>
        </form>
      </dialog>
    </section>
  );
}
