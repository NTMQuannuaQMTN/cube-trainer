import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { State } from "../../cube/facelets";
import { boundaryLabel, formatTime, type BoundaryId, type Markers } from "../../review/markers";
import { applyProposal, checkReading, type Proposal, type ReadingCheck } from "../../review/scanCheck";
import { applyToTypedText, readChars, readingToText, readText, type Resolution, type TextReading } from "../../review/scanText";
import { checkImageFile, scanImageFile } from "../../review/ocr/scanImage";
import { STEP_LABELS, type SolutionReading, type StepResult } from "../../review/solveState";
import { labelText, type CaseLabel } from "../../training/cases";
import { Badge, Notice } from "../../ui/common";
import { ConfirmChange, ScanReview } from "./ScanReview";

/** The boundary each step ends at. */
const STEP_END: Record<StepResult["id"], BoundaryId> = {
  cross: "cross", pair1: "pair1", pair2: "pair2", pair3: "pair3", pair4: "f2l", oll: "oll", pll: "end",
};

interface Props {
  solution: string | undefined;
  reading: SolutionReading;
  hasScramble: boolean;
  /** The scrambled cube (to check the moves against), if the scramble is known. */
  scrambleState: State | null;
  markers: Markers;
  oll: CaseLabel;
  pll: CaseLabel;
  /** Save the typed text as it is (undefined removes it). */
  onSave: (text: string | undefined) => void;
  /** Put the move-derived marks, skips and cases into the review; returns an error message or null. */
  onApply: (what: { marks: boolean; cases: boolean }) => string | null;
  onSeek?: (t: number) => void;
}

/**
 * Type or paste the solve's moves. The cube is replayed from the scramble one
 * turn at a time, and each step's end is read from the stickers: when the
 * cross, each pair, F2L, OLL and PLL were actually finished, and which OLL and
 * PLL came up.
 */
export function SolutionCard(p: Props) {
  const [editing, setEditing] = useState(p.solution === undefined);
  const [text, setText] = useState(p.solution ?? "");
  const [message, setMessage] = useState<{ tone: "success" | "mistake"; text: string } | null>(null);
  const [scan, setScan] = useState<{ reading: TextReading; check: ReadingCheck; imageUrl: string } | null>(null);
  const [scanning, setScanning] = useState(false);
  const [fixing, setFixing] = useState(false);
  const id = useId();
  const r = p.reading;
  const urlRef = useRef<string | null>(null);
  const dropImage = () => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
  };
  useEffect(() => dropImage, []);

  /** The saved text read move by move, and checked against the cube. */
  const typed = useMemo(() => {
    if (!p.solution?.trim()) return null;
    const reading = readText(p.solution, "moves");
    return { reading, check: checkReading(reading, p.scrambleState) };
  }, [p.solution, p.scrambleState]);

  const onScanFile = async (file: File | undefined) => {
    if (!file) return;
    const ok = checkImageFile(file);
    if (!ok.ok) {
      setMessage({ tone: "mistake", text: ok.message });
      return;
    }
    dropImage();
    const url = URL.createObjectURL(file);
    urlRef.current = url;
    setMessage(null);
    setScanning(true);
    try {
      const res = await scanImageFile(file);
      const reading = readChars(res.lines, "moves", "scan");
      const check = checkReading(reading, p.scrambleState);
      if (res.reason) check.problems.unshift({ severity: "error", text: res.reason });
      setScan({ reading, check, imageUrl: url });
    } catch {
      dropImage();
      setMessage({ tone: "mistake", text: "This image couldn't be read. Try a PNG or JPEG screenshot, or type the moves." });
    } finally {
      setScanning(false);
    }
  };
  const useScan = (decisions: Map<number, Resolution>) => {
    if (!scan) return;
    const next = readingToText(scan.reading, decisions);
    setScan(null);
    dropImage();
    setText(next);
    p.onSave(next);
    setEditing(false);
  };
  const useFixes = (decisions: Map<number, Resolution>) => {
    if (!typed || !p.solution) return;
    p.onSave(applyToTypedText(p.solution, typed.reading, decisions));
    setFixing(false);
  };
  const applyChange = (pr: Proposal) => {
    if (!typed || !p.solution) return;
    p.onSave(applyProposal(p.solution, typed.reading, pr));
    setMessage({ tone: "success", text: `Changed: ${pr.text}. Steps and times were worked out again from the new moves.` });
  };

  const save = () => {
    const t = text.trim() ? text : undefined;
    p.onSave(t);
    setMessage(null);
    setEditing(t === undefined);
  };
  const apply = (what: { marks: boolean; cases: boolean }) => {
    const err = p.onApply(what);
    setMessage(err ? { tone: "mistake", text: err } : { tone: "success", text: what.marks ? "Marks, skips and cases set from the moves." : "Cases set from the moves." });
  };

  return (
    <div className="card" data-testid="solution-card">
      <div className="card-head">
        <h2 id={`${id}-title`}>Solution</h2>
        {r.kind === "traced" && <Badge tone="info">Read from the cube's state</Badge>}
      </div>
      {editing ? (
        <form
          className="scramble-form"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <label htmlFor={`${id}-input`} className="muted small">
            Paste or type the moves of this solve (a reconstruction, or a smart cube's move list). One step per line is fine; text after <code>//</code> is ignored. Add <code>@time</code> after a turn — the video time it finished, like <code className="mono">R@3.21</code> — and the step marks come out exact.
          </label>
          <textarea
            id={`${id}-input`}
            className="mono scramble-input"
            rows={5}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={"x2 // inspection\nF R' D2 L D' // cross\nU R U' R' // pair 1\n…"}
            spellCheck={false}
            autoComplete="off"
            data-testid="solution-input"
          />
          <div className="row-actions">
            <button type="submit" className="btn btn-primary btn-sm" data-testid="solution-save">
              Save moves
            </button>
            <label className={`btn btn-secondary btn-sm file-btn${scanning ? " is-busy" : ""}`}>
              {scanning ? "Reading image…" : "Scan from image"}
              <input
                type="file"
                accept="image/*"
                className="visually-hidden"
                disabled={scanning}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  void onScanFile(f);
                }}
                data-testid="solution-scan-input"
              />
            </label>
            {p.solution !== undefined && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setText(p.solution ?? "");
                  setEditing(false);
                }}
              >
                Cancel
              </button>
            )}
          </div>
        </form>
      ) : null}
      {editing && message && (
        <Notice tone={message.tone} role={message.tone === "mistake" ? "alert" : "status"}>
          {message.text}
        </Notice>
      )}
      {editing && scan && (
        <ScanReview
          reading={scan.reading}
          check={scan.check}
          imageUrl={scan.imageUrl}
          useLabel="Use these moves"
          onUse={useScan}
          onCancel={() => {
            setScan(null);
            dropImage();
          }}
        />
      )}
      {!editing && (
        <>
          {typed && typed.reading.tokens.some((t) => t.status !== "ok") && (
            <Notice tone="warning" title="Some moves need a look" role={r.kind === "unreadable" ? "status" : "alert"}>
              <ul className="small" data-testid="solution-token-flags">
                {typed.check.flags
                  .filter((f) => typed.reading.tokens[f.index]?.status !== "ok")
                  .map((f) => (
                    <li key={f.index}>
                      Move {f.index + 1} ({typed.reading.tokens[f.index]?.raw}): {f.reason}
                    </li>
                  ))}
              </ul>
              {!fixing && (
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setFixing(true)} data-testid="solution-fix">
                  Decide them one by one
                </button>
              )}
            </Notice>
          )}
          {fixing && typed && (
            <ScanReview reading={typed.reading} check={typed.check} useLabel="Save with these decisions" onUse={useFixes} onCancel={() => setFixing(false)} />
          )}
          {r.kind === "unreadable" && (
            <Notice tone="warning" title="These moves can't be followed yet" role="alert">
              {r.message} Your text is saved as it is; edit it when you're ready.
            </Notice>
          )}
          {r.kind === "traced" && <Traced {...p} reading={r} onApplyClick={apply} check={typed?.check ?? null} onApplyChange={applyChange} />}
          {message && (
            <Notice tone={message.tone} role={message.tone === "mistake" ? "alert" : "status"}>
              {message.text}
            </Notice>
          )}
          <div className="row-actions">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                setText(p.solution ?? "");
                setEditing(true);
              }}
              data-testid="solution-edit"
            >
              Edit moves
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setText("");
                setMessage(null);
                p.onSave(undefined);
                setEditing(true);
              }}
            >
              Remove
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/** A proposed fix with a button that shows it before → after, and applies it only when confirmed. */
function ProposalItem({ proposal, onApply, timed }: { proposal: Proposal; onApply: (p: Proposal) => void; timed: boolean }) {
  const [open, setOpen] = useState(false);
  const inserts = proposal.edits.some((e) => e.kind === "insert");
  return (
    <li>
      {proposal.text}{" "}
      {!open && (
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(true)} data-testid="proposal-review">
          Review change
        </button>
      )}
      {open && (
        <ConfirmChange
          proposal={proposal}
          note={timed && inserts ? "The inserted turn has no time; the marks around it come from the turns that have one." : timed ? "Changed turns keep their times; the step marks are worked out again." : undefined}
          onApply={() => {
            setOpen(false);
            onApply(proposal);
          }}
          onCancel={() => setOpen(false)}
        />
      )}
    </li>
  );
}

function Traced(p: Props & { reading: Extract<SolutionReading, { kind: "traced" }>; onApplyClick: (what: { marks: boolean; cases: boolean }) => void; check: ReadingCheck | null; onApplyChange: (pr: Proposal) => void }) {
  const { trace, marks, timed } = p.reading;
  const moves = trace.moves;
  const markCount = Object.keys(marks.markers).length;
  const casesKnown = trace.oll.kind !== "unknown" || trace.pll.kind !== "unknown";
  const casesDiffer = (trace.oll.kind !== "unknown" && JSON.stringify(trace.oll) !== JSON.stringify(p.oll)) || (trace.pll.kind !== "unknown" && JSON.stringify(trace.pll) !== JSON.stringify(p.pll));
  const timeOf = (count: number) => (count >= 1 ? moves[count - 1]!.t : null);

  return (
    <>
      {!p.hasScramble && (
        <Notice tone="info" role="status">
          No scramble entered, so the starting cube is worked out from these moves, assuming the solve ended solved. Enter the scramble to have the moves checked too.
        </Notice>
      )}
      {!trace.solvedAtEnd && (
        <Notice tone="warning" title="After these moves the cube isn't solved" role="alert">
          {p.check?.proposals.length ? (
            <>
              {trace.repairs.length ? "One change would fix it — a typo, or a turn missed" : "These changes would fix it"}. Nothing changes until you review and apply one:
              <ul data-testid="solution-repairs">
                {p.check.proposals.map((x) => (
                  <ProposalItem key={x.id} proposal={x} onApply={p.onApplyChange} timed={timed > 0} />
                ))}
              </ul>
            </>
          ) : (
            <>Check the scramble and the moves. No change of one or two turns makes them solve the cube.</>
          )}{" "}
          Steps below are those reached before then.
        </Notice>
      )}
      {p.check && p.check.flags.length > 0 && (
        <div className="small" data-testid="solution-flags">
          <p>
            <strong>Moves to check</strong> (numbered from the first move):
          </p>
          <ul>
            {p.check.flags.map((f) => (
              <li key={f.index} data-index={f.index} data-severity={f.severity}>
                Move {f.index + 1} ({trace.moves[f.index]?.notation ?? "?"}): {f.reason}
              </li>
            ))}
          </ul>
          {trace.solvedAtEnd && p.check.proposals.length > 0 && (
            <ul data-testid="solution-proposals">
              {p.check.proposals.map((x) => (
                <ProposalItem key={x.id} proposal={x} onApply={p.onApplyChange} timed={timed > 0} />
              ))}
            </ul>
          )}
        </div>
      )}
      {trace.crossColor === null ? (
        <p className="small" data-testid="solution-nocross">No cross is ever finished in these moves, so no steps can be read.</p>
      ) : (
        <>
          <p className="small">
            Cross on <strong>{trace.crossColor}</strong> · {moves.filter((m) => !m.rotation).length} turns
            {timed > 0 && timed < moves.length && <> · {timed} of {moves.length} moves have times</>}
          </p>
          <table className="breakdown solution-steps" data-testid="solution-steps">
            <thead>
              <tr>
                <th scope="col">Step</th>
                <th scope="col">Turns</th>
                <th scope="col">Ends</th>
              </tr>
            </thead>
            <tbody>
              {trace.steps.map((s) => {
                const t = timeOf(s.to);
                const end = STEP_END[s.id];
                const mark = p.markers[end];
                return (
                  <tr key={s.id} data-step={s.id}>
                    <th scope="row">
                      {STEP_LABELS[s.id]}
                      <div className="mono small muted solution-moves" title={moves.slice(s.from, s.to).map((m) => m.notation).join(" ")}>
                        {moves.slice(s.from, s.to).map((m) => m.notation).join(" ") || "—"}
                      </div>
                    </th>
                    <td className="mono">{s.turns}</td>
                    <td>
                      {t !== null ? (
                        p.onSeek ? (
                          <button type="button" className="btn btn-ghost btn-sm mono" onClick={() => p.onSeek!(t)} aria-label={`Go to ${boundaryLabel(end)} at ${formatTime(t)}`}>
                            {formatTime(t)}
                          </button>
                        ) : (
                          <span className="mono">{formatTime(t)}</span>
                        )
                      ) : (
                        <span className="muted small">turn {s.to}</span>
                      )}
                      {mark !== undefined && t !== null && Math.abs(mark - t) > 0.005 && (
                        <div className="muted small">marked {formatTime(mark)}</div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="small" data-testid="solution-cases">
            OLL: <strong>{labelText(trace.oll, "OLL")}</strong> · PLL: <strong>{labelText(trace.pll, "PLL")}</strong>
          </p>
          {marks.notes.length > 0 && (
            <ul className="small muted">
              {marks.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
          {timed === 0 && (
            <p className="muted small">
              No times on these moves, so no marks come from them. Motion suggestions use their turn counts to choose pauses; add <code className="mono">@time</code> to turns for exact marks.
            </p>
          )}
          <div className="row-actions">
            {markCount > 0 && (
              <button type="button" className="btn btn-primary btn-sm" onClick={() => p.onApplyClick({ marks: true, cases: true })} data-testid="solution-apply">
                Use {markCount === 1 ? "this mark" : `these ${markCount} marks`} and the cases
              </button>
            )}
            {markCount === 0 && casesKnown && casesDiffer && (
              <button type="button" className="btn btn-primary btn-sm" onClick={() => p.onApplyClick({ marks: false, cases: true })} data-testid="solution-apply-cases">
                Use these cases
              </button>
            )}
          </div>
          {markCount > 0 && marks.untimed.length > 0 && (
            <p className="muted small">No time on the turn ending {marks.untimed.map(boundaryLabel).join(", ")}: those marks are left for you.</p>
          )}
        </>
      )}
    </>
  );
}
