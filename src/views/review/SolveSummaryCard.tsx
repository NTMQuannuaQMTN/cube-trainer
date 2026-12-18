import type { CSSProperties } from "react";
import { adviseSlowest, type AdviceInput, type PhaseAction, type PhaseAdvice } from "../../coach/phaseAdvice";
import { boundaryLabel, formatDuration, type BoundaryId } from "../../review/markers";
import { phaseLabel, type BarSegment, type PhaseId, type PhaseSummary, type SolveSummary } from "../../review/solveSummary";
import type { SolveReview } from "../../storage/model";
import { Badge, Icon, Notice } from "../../ui/common";

/** A block narrower than this share of the bar prints no label (the table and tooltip still carry it). */
const MIN_LABEL_SHARE = 0.09;

const pct = (x: number) => `${Math.round(x * 100)}%`;
const signed = (s: number) => `${s >= 0 ? "+" : "−"}${Math.abs(s).toFixed(2)} s`;
const needText = (ids: readonly BoundaryId[]) => ids.map(boundaryLabel).join(" + ");

export interface SolveSummaryCardProps {
  summary: SolveSummary;
  review: SolveReview;
  /** Drill records, used only in the slowest-phase advice for OLL/PLL. */
  drills: AdviceInput;
  /** Play a section of the attached video; absent when no video is attached. */
  onPlaySection?: (from: BoundaryId, to: BoundaryId) => void;
  onDrill?: (caseId: string) => void;
  onIdentifyCase?: (phase: "oll" | "pll") => void;
}

/**
 * One solve at a glance: a bar of the phases in proportion, the slowest
 * phase with advice tied to its numbers, a comparison with earlier reviewed
 * solves, and recognition vs execution where measured. Missing marks are
 * shown as unknown, never filled in.
 */
export function SolveSummaryCard(props: SolveSummaryCardProps) {
  const { summary: s, review } = props;
  const anyKnown = s.segments.length > 0;
  const drawable = s.segments.some((x) => x.durationSec > 0);
  const advice = adviseSlowest(s, review, props.drills);
  const slowestIds: PhaseId[] = s.slowest.kind === "known" ? [s.slowest.phase] : s.slowest.kind === "tie" ? s.slowest.phases : [];
  const tie = slowestIds.length > 1;
  const anySplit = s.phases.some((p) => p.split !== null);
  const anyHistory = s.phases.some((p) => p.history !== null);

  return (
    <div className="card solve-summary" aria-labelledby="summary-title" data-testid="solve-summary">
      <div className="card-head">
        <h2 id="summary-title">Solve at a glance</h2>
        <span className="summary-total" data-testid="summary-total">
          {s.totalSec !== null ? (
            <>
              <span className="mono summary-total-value">{formatDuration(s.totalSec)}</span> <span className="muted small">total</span>
            </>
          ) : (
            <span className="muted small">{s.invalid ? "Total unavailable" : "Total unknown"}</span>
          )}
        </span>
      </div>

      {s.invalid ? (
        <Notice tone="warning" title={s.invalid.kind === "non-finite" ? "Some marks aren't valid times" : "Marks are out of order"} role="alert">
          {s.invalid.kind === "non-finite" ? (
            <>Check {needText(s.invalid.marks)}: the saved value isn't a time.</>
          ) : (
            <>{needText(s.invalid.marks)} go backwards in time.</>
          )}{" "}
          No phase times are shown until the marks under “Phase boundaries” are fixed.
        </Notice>
      ) : !anyKnown ? (
        <p className="muted summary-empty" data-testid="summary-empty">
          Mark at least two phase boundaries (for example Solve start and Cross complete) to see the phases here.
        </p>
      ) : !drawable ? (
        <p className="muted summary-empty" data-testid="summary-zero">
          The marked phases are all 0.00 s long, so there is nothing to draw. Check that each mark is at the right moment.
        </p>
      ) : (
        <PhaseBar summary={s} slowest={slowestIds} />
      )}

      <table className="summary-table" data-testid="summary-table">
        <thead>
          <tr>
            <th scope="col">Phase</th>
            <th scope="col">Time</th>
            <th scope="col">Share</th>
            {anyHistory && <th scope="col">vs your average</th>}
            {anySplit && <th scope="col">Recognition / execution</th>}
          </tr>
        </thead>
        <tbody>
          {s.phases.map((p) => (
            <PhaseRow key={p.id} p={p} slowest={slowestIds.includes(p.id)} tie={tie} showHistory={anyHistory} showSplit={anySplit} />
          ))}
        </tbody>
      </table>

      <ul className="summary-notes small muted">
        {!anyHistory && (
          <li data-testid="summary-no-history">
            No earlier reviewed solves to compare with yet. Review another solve and each phase is compared with your average.
          </li>
        )}
        {anyHistory && (
          <li>
            Average over earlier reviewed solves ({s.earlierSolves}) where that phase was marked. Skips are left out.
          </li>
        )}
        {s.pairIssues.length > 0 && (
          <li data-testid="summary-pair-issues">
            Pair marks out of order or outside F2L ({needText(s.pairIssues)}): individual pair times and pair ticks are left out until they're fixed.
          </li>
        )}
        {!anySplit && (
          <li data-testid="summary-no-split">
            Recognition vs execution: not measured. Each phase runs from one mark to the next, so it includes recognising the case, AUF and turning together.
          </li>
        )}
      </ul>

      <SlowestPanel {...props} advice={advice} tie={tie} />
    </div>
  );
}

function PhaseBar({ summary: s, slowest }: { summary: SolveSummary; slowest: readonly PhaseId[] }) {
  const span = s.segments.reduce((sum, x) => sum + x.durationSec, 0);
  const start = s.segments[0]?.startSec ?? 0;
  const describe = (seg: BarSegment) => {
    const name = seg.phases.map(phaseLabel).join(" + ");
    const share = s.totalSec ? `, ${pct(seg.durationSec / s.totalSec)} of the solve` : "";
    const split = seg.phases.length > 1 ? " (split between them not marked)" : "";
    return `${name}: ${formatDuration(seg.durationSec)}${share}${split}`;
  };
  const stubs = (ids: PhaseId[], where: "start" | "end") =>
    ids.length ? (
      <div className={`phase-block phase-stub phase-stub-${where}`} role="listitem" tabIndex={0} aria-label={`${ids.map(phaseLabel).join(" + ")}: not marked`} data-testid={`phase-stub-${where}`}>
        <span className="phase-block-label">?</span>
        <span className="phase-tip">
          <strong>{ids.map(phaseLabel).join(" + ")}</strong>
          <span>Not marked, length unknown</span>
        </span>
      </div>
    ) : null;

  return (
    <figure className="phase-figure">
      <div className="phase-flags" aria-hidden="true">
        {s.segments.map((seg, i) => {
          const isSlow = seg.phases.length === 1 && slowest.includes(seg.phases[0]!);
          return isSlow && span > 0 ? (
            <span key={i} className="phase-flag" style={{ left: `${((seg.startSec - start + seg.durationSec / 2) / span) * 100}%` }}>
              {slowest.length > 1 ? "Joint slowest" : "Slowest"} ▾
            </span>
          ) : null;
        })}
      </div>
      <div className="phase-bar" role="list" aria-label="Phases of this solve, in order" data-testid="phase-bar">
        {stubs(s.leadingUnknown, "start")}
        <div className="phase-scale">
          {s.segments.map((seg, i) => {
            if (seg.durationSec <= 0 || span <= 0) return null; // a skipped phase draws nothing
            const single = seg.phases.length === 1 ? seg.phases[0]! : null;
            const share = s.totalSec ? seg.durationSec / s.totalSec : seg.durationSec / span;
            const label = single ? (s.totalSec ? pct(share) : formatDuration(seg.durationSec)) : "?";
            const ticks = single === "f2l" ? s.pairTicks.filter((t) => t > seg.startSec && t < seg.startSec + seg.durationSec) : [];
            return (
              <div
                key={i}
                role="listitem"
                tabIndex={0}
                className={`phase-block ${single ? `phase-${single}` : "phase-merged"} ${single && slowest.includes(single) ? "is-slowest" : ""}`}
                style={{ flexGrow: seg.durationSec, flexBasis: 0 } as CSSProperties}
                aria-label={describe(seg)}
                data-phases={seg.phases.join(",")}
              >
                {seg.durationSec / span >= MIN_LABEL_SHARE && <span className="phase-block-label">{label}</span>}
                {ticks.map((t) => (
                  <span key={t} className="pair-tick" style={{ left: `${((t - seg.startSec) / seg.durationSec) * 100}%` }} aria-hidden="true" />
                ))}
                <span className="phase-tip">
                  <strong>{seg.phases.map(phaseLabel).join(" + ")}</strong>
                  <span>{formatDuration(seg.durationSec)}{s.totalSec ? ` · ${pct(seg.durationSec / s.totalSec)} of the solve` : ""}</span>
                  {!single && <span>Split between them not marked</span>}
                  {ticks.length > 0 && <span>Ticks: marked pair boundaries</span>}
                </span>
              </div>
            );
          })}
        </div>
        {stubs(s.trailingUnknown, "end")}
      </div>
      <figcaption className="phase-legend small">
        {s.phases.map((p) => (
          <span key={p.id} className="legend-item">
            <span className={`legend-swatch phase-${p.id}`} aria-hidden="true" />
            {p.label}
            {p.stage.status === "skipped" && <span className="muted"> (skipped)</span>}
          </span>
        ))}
        {s.segments.some((x) => x.phases.length > 1) && (
          <span className="legend-item">
            <span className="legend-swatch phase-merged" aria-hidden="true" />
            Split not marked
          </span>
        )}
      </figcaption>
    </figure>
  );
}

function PhaseRow({ p, slowest, tie, showHistory, showSplit }: { p: PhaseSummary; slowest: boolean; tie: boolean; showHistory: boolean; showSplit: boolean }) {
  const v = p.stage.value;
  return (
    <tr className={slowest ? "is-slowest" : undefined} data-phase={p.id}>
      <th scope="row">
        <span className={`legend-swatch phase-${p.id}`} aria-hidden="true" />
        {p.label}
        {slowest && <Badge tone="neutral">{tie ? "Joint slowest" : "Slowest"}</Badge>}
        {p.fromSuggestion && <Badge tone="warning">Suggested mark</Badge>}
      </th>
      <td>
        {p.invalid ? (
          <span className="muted">Invalid marks</span>
        ) : p.stage.status === "skipped" ? (
          <span className="mono">0.00 s <span className="muted">skip</span></span>
        ) : v !== null ? (
          <span className="mono">{formatDuration(v)}</span>
        ) : (
          <span className="muted">Not available{p.stage.missing?.length ? `: needs ${needText(p.stage.missing)}` : ""}</span>
        )}
      </td>
      <td>{p.share !== null ? <span className="mono">{pct(p.share)}</span> : <span className="muted">—</span>}</td>
      {showHistory && (
        <td>
          {p.deltaSec !== null && p.history ? (
            <span className="mono" title={`Your average: ${formatDuration(p.history.meanSec)} over ${p.history.count} earlier solve${p.history.count === 1 ? "" : "s"}`}>
              {signed(p.deltaSec)} <span className="muted">vs {formatDuration(p.history.meanSec)}</span>
            </span>
          ) : p.history ? (
            <span className="muted">avg {formatDuration(p.history.meanSec)}</span>
          ) : (
            <span className="muted">no earlier data</span>
          )}
        </td>
      )}
      {showSplit && (
        <td>
          {p.split ? (
            <SplitBar split={p.split} />
          ) : (
            <span className="muted">not measured</span>
          )}
        </td>
      )}
    </tr>
  );
}

function SplitBar({ split }: { split: NonNullable<PhaseSummary["split"]> }) {
  const sum = split.recognitionSec + split.executionSec;
  const r = sum > 0 ? split.recognitionSec / sum : 0;
  return (
    <span className="split" data-testid="phase-split">
      <span className="split-bar" aria-hidden="true">
        <span className="split-rec" style={{ flexGrow: r }} />
        <span className="split-exec" style={{ flexGrow: 1 - r }} />
      </span>
      <span className="mono small">
        recognition {formatDuration(split.recognitionSec)} · execution {formatDuration(split.executionSec)}
      </span>
    </span>
  );
}

function SlowestPanel(props: SolveSummaryCardProps & { advice: PhaseAdvice[]; tie: boolean }) {
  const { summary: s, advice, tie } = props;
  if (s.invalid || !s.segments.length) return null;
  if (s.slowest.kind === "none") {
    return (
      <div className="slowest-panel is-pending" data-testid="slowest-none">
        <h3>Slowest phase</h3>
        <p className="small">No phase took any time between these marks, so none is slowest. Check that the marks are at the right moments.</p>
      </div>
    );
  }
  if (!advice.length) {
    const needs = s.slowest.kind === "unknown" ? s.slowest.needs : [];
    return (
      <div className="slowest-panel is-pending" data-testid="slowest-pending">
        <h3>Slowest phase</h3>
        <p className="small">
          Can't be named from these marks yet: a phase whose time is unknown could be the slowest.
          {needs.length > 0 && <> Mark <strong>{needText(needs)}</strong> to settle it.</>}
        </p>
      </div>
    );
  }
  const names = advice.map((a) => phaseLabel(a.phase));
  return (
    <div className="slowest-panel" data-testid="slowest-advice" data-phase={advice.map((a) => a.phase).join(",")}>
      <h3>
        <Icon name="target" /> {tie ? `Joint slowest: ${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : `Slowest phase: ${names[0]}`}
      </h3>
      {advice.map((a) => (
        <div key={a.phase} className="slowest-block" data-phase={a.phase}>
          {tie && <h4>{phaseLabel(a.phase)}</h4>}
          <ul className="slowest-facts">
            {a.facts.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
          <p className="slowest-tip">{a.tip}</p>
          <AdviceAction {...props} action={a.action} phase={a.phase} />
          {a.caveat && <p className="muted small slowest-caveat">{a.caveat}</p>}
        </div>
      ))}
    </div>
  );
}

function AdviceAction({ action, phase, onPlaySection, onDrill, onIdentifyCase }: SolveSummaryCardProps & { action: PhaseAction | null; phase: PhaseId }) {
  if (!action) return null;
  switch (action.kind) {
    case "rewatch":
      return onPlaySection ? (
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => onPlaySection(action.from, action.to)}>
          <Icon name="play" /> {action.label}
        </button>
      ) : (
        <p className="muted small">Attach the video to play this section.</p>
      );
    case "drill":
      return onDrill ? (
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => onDrill(action.caseId)} data-testid="slowest-drill">
          {action.label}
        </button>
      ) : null;
    case "identify-case":
      return onIdentifyCase && (phase === "oll" || phase === "pll") ? (
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => onIdentifyCase(phase)}>
          {action.label}
        </button>
      ) : null;
  }
}
