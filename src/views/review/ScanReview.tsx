import { useId, useMemo, useState } from "react";
import type { Proposal, ReadingCheck } from "../../review/scanCheck";
import type { ReadToken, Resolution, TextReading } from "../../review/scanText";
import { Badge, Notice } from "../../ui/common";

interface Props {
  reading: TextReading;
  check: ReadingCheck;
  /** Object URL of the scanned image, shown beside the reading (scans only). */
  imageUrl?: string;
  /** Called with the person's decisions once every flagged move has one. */
  onUse: (decisions: Map<number, Resolution>) => void;
  onCancel: () => void;
  useLabel: string;
}

const scoreText = (tok: ReadToken) => (tok.score === null ? null : tok.score.toFixed(2));

/**
 * The moves as read, one chip per move, for the person to check. Unsure and
 * invalid moves, and moves flagged by the checks, each need a decision (use
 * an option, type it, remove it, or keep it as read) before the reading can
 * be used. Nothing is changed without one.
 */
export function ScanReview(p: Props) {
  const id = useId();
  const [decisions, setDecisions] = useState<Map<number, Resolution>>(() => new Map());
  const [open, setOpen] = useState<number | null>(null);
  const [typed, setTyped] = useState("");
  const [reviewing, setReviewing] = useState<Proposal | null>(null);
  const flagsBy = useMemo(() => new Map(p.check.flags.map((f) => [f.index, f])), [p.check.flags]);
  const toks = p.reading.tokens;
  const needs = (t: ReadToken) => t.status !== "ok" || flagsBy.has(t.index);
  const pending = toks.filter((t) => needs(t) && !decisions.has(t.index));
  const blockingProblem = p.check.problems.some((x) => x.severity === "error") && toks.length === 0;
  const scan = p.reading.source === "scan";

  const decide = (index: number, r: Resolution) => {
    setDecisions((d) => new Map(d).set(index, r));
    setOpen(null);
    setTyped("");
  };

  const applyProposal = (pr: Proposal) => {
    setDecisions((d) => {
      const next = new Map(d);
      for (const e of pr.edits) {
        if (e.kind === "change") next.set(e.index, { kind: "use", text: e.move });
        else if (e.kind === "delete") for (let k = 0; k < e.count; k++) next.set(e.index + k, { kind: "use", text: "" });
        else if (e.index < toks.length) next.set(e.index, { kind: "use", text: `${e.move} ${toks[e.index]!.move ?? toks[e.index]!.raw}` });
        else {
          const last = toks[toks.length - 1]!;
          next.set(last.index, { kind: "use", text: `${last.move ?? last.raw} ${e.move}` });
        }
      }
      // Every move flagged for the same reason is decided by this change too.
      for (const k of pr.indices) if (!next.has(k)) next.set(k, { kind: "keep" });
      return next;
    });
    setReviewing(null);
  };

  const lines = [...new Set(toks.map((t) => t.line))];
  const openTok = open !== null ? toks[open] : undefined;

  return (
    <div className="scan-review" data-testid="scan-review" aria-labelledby={`${id}-title`}>
      <div className="card-head">
        <h3 id={`${id}-title`}>{scan ? "Read from your image" : "Check these moves"}</h3>
        {scan ? <Badge tone="info">Scanned on this device</Badge> : <Badge tone="neutral">Typed — no scan confidence</Badge>}
      </div>
      {scan && (
        <p className="muted small">
          Each move shows its <strong>match score</strong>: how closely the least clear character's shape matched the nearest letter (0–1). It is not a probability. Highlighted characters were unclear.
        </p>
      )}
      {p.imageUrl && <img src={p.imageUrl} alt="The image you chose" className="scan-image" />}
      <div data-testid="scan-problems" data-count={p.check.problems.length}>
        {p.check.problems.map((x) => (
          <Notice key={x.text} tone={x.severity === "error" ? "mistake" : "warning"} role={x.severity === "error" ? "alert" : "status"}>
            {x.text}
          </Notice>
        ))}
      </div>
      {toks.length > 0 && (
        <div className="scan-lines" data-testid="scan-tokens">
          {lines.map((li) => (
            <div className="scan-line" key={li}>
              {toks
                .filter((t) => t.line === li)
                .map((t) => {
                  const d = decisions.get(t.index);
                  const flag = flagsBy.get(t.index);
                  const status = d ? "decided" : t.status !== "ok" ? t.status : flag ? "flagged" : "ok";
                  const shown = d?.kind === "use" ? d.text || "removed" : t.move ?? "?";
                  const sc = scoreText(t);
                  return (
                    <button
                      key={t.index}
                      type="button"
                      className={`scan-tok scan-tok-${status}${open === t.index ? " is-open" : ""}`}
                      onClick={() => setOpen(open === t.index ? null : t.index)}
                      aria-expanded={open === t.index}
                      aria-label={`Move ${t.index + 1}: read "${t.raw}"${t.move ? ` as ${t.move}` : ", no reading"}; ${status === "ok" ? "clear" : status === "decided" ? `decided: ${shown}` : status === "flagged" ? "flagged by a check" : status}${sc ? `; match score ${sc}` : scan ? "" : "; typed, no scan confidence"}`}
                      data-testid="scan-token"
                      data-index={t.index}
                      data-status={status}
                      data-move={t.move ?? ""}
                      data-score={sc ?? "none"}
                      data-t={t.t ?? ""}
                      data-flagged={status !== "ok" && status !== "decided" ? "true" : "false"}
                    >
                      <span className="scan-raw mono">
                        {t.chars.map((c, k) =>
                          c.unsure ? (
                            <mark key={k} className="char-unsure">
                              {c.ch}
                            </mark>
                          ) : (
                            <span key={k}>{c.ch}</span>
                          ),
                        )}
                      </span>
                      {(shown !== t.raw || status !== "ok") && <span className="scan-read mono">{d ? `→ ${shown}` : t.move && t.move !== t.raw ? `→ ${t.move}` : status === "invalid" ? "?" : ""}</span>}
                      <span className="scan-score">{sc ?? (scan ? "—" : "typed")}</span>
                    </button>
                  );
                })}
            </div>
          ))}
        </div>
      )}

      {openTok && (
        <div className="scan-detail" data-testid="scan-detail">
          <p className="small">
            <strong>Move {openTok.index + 1}</strong>: read <code className="mono">{openTok.raw}</code>
            {openTok.move ? (
              <>
                {" "}
                as <code className="mono">{openTok.move}</code>
              </>
            ) : (
              ", with no reading offered"
            )}
            {openTok.score !== null ? ` · match score ${openTok.score.toFixed(2)}` : scan ? "" : " · typed (no scan confidence)"}
          </p>
          {[...openTok.reasons, ...(flagsBy.get(openTok.index) && openTok.status === "ok" ? [flagsBy.get(openTok.index)!.reason] : [])].map((r) => (
            <p key={r} className="small warn-text">
              {r}
            </p>
          ))}
          <div className="row-actions">
            {openTok.options.map((o) => (
              <button key={o} type="button" className="btn btn-secondary btn-sm mono" onClick={() => decide(openTok.index, { kind: "use", text: o })} data-testid="scan-option">
                Use {o}
              </button>
            ))}
            {openTok.move && openTok.status === "ok" && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => decide(openTok.index, { kind: "keep" })} data-testid="scan-keep">
                Keep {openTok.move}
              </button>
            )}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => decide(openTok.index, { kind: "use", text: "" })}>
              Remove this move
            </button>
          </div>
          <form
            className="row-actions"
            onSubmit={(e) => {
              e.preventDefault();
              if (typed.trim()) decide(openTok.index, { kind: "use", text: typed.trim() });
            }}
          >
            <label className="small" htmlFor={`${id}-typed`}>
              Or type it:
            </label>
            <input id={`${id}-typed`} className="mono scan-typed" value={typed} onChange={(e) => setTyped(e.target.value)} spellCheck={false} autoComplete="off" data-testid="scan-type" />
            <button type="submit" className="btn btn-secondary btn-sm">
              Use
            </button>
          </form>
        </div>
      )}

      {p.check.flags.length > 0 && (
        <ul className="small scan-flags" data-testid="scan-flags">
          {p.check.flags.map((f) => (
            <li key={f.index} className={decisions.has(f.index) ? "muted" : undefined}>
              <button type="button" className="link-btn" onClick={() => setOpen(f.index)}>
                Move {f.index + 1} ({toks[f.index]?.raw})
              </button>
              : {f.reason}
              {decisions.has(f.index) && " — decided"}
            </li>
          ))}
        </ul>
      )}

      {p.check.proposals.length > 0 && (
        <div className="small">
          <p>Changes that would fix this (nothing changes until you apply one):</p>
          <ul data-testid="scan-proposals">
            {p.check.proposals.map((pr) => (
              <li key={pr.id}>
                {pr.text}{" "}
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setReviewing(pr)}>
                  Review change
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {reviewing && <ConfirmChange proposal={reviewing} onApply={() => applyProposal(reviewing)} onCancel={() => setReviewing(null)} />}

      <div className="row-actions">
        <button type="button" className="btn btn-primary btn-sm" disabled={pending.length > 0 || blockingProblem || toks.length === 0} onClick={() => p.onUse(decisions)} data-testid="scan-use">
          {p.useLabel}
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={p.onCancel} data-testid="scan-cancel">
          Cancel
        </button>
        {pending.length > 0 && (
          <span className="small warn-text" data-testid="scan-pending" role="status">
            {pending.length === 1 ? "1 move needs" : `${pending.length} moves need`} your decision: open {pending.length === 1 ? "it" : "each"} above.
          </span>
        )}
      </div>
    </div>
  );
}

/** Shows a proposed change as before → after; applies it only on the person's say-so. */
export function ConfirmChange({ proposal, onApply, onCancel, note }: { proposal: Proposal; onApply: () => void; onCancel: () => void; note?: string }) {
  return (
    <div className="scan-confirm" role="group" aria-label={`Proposed change: ${proposal.text}`} data-testid="confirm-change">
      <p className="small">
        <strong>{proposal.text}</strong>
      </p>
      <p className="small mono">
        <span className="muted">Before:</span> {proposal.before}
      </p>
      <p className="small mono">
        <span className="muted">After:</span> {proposal.after}
      </p>
      {note && <p className="small muted">{note}</p>}
      <div className="row-actions">
        <button type="button" className="btn btn-primary btn-sm" onClick={onApply} data-testid="confirm-apply">
          Apply this change
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
