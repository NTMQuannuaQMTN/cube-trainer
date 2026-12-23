import { useEffect, useMemo, useRef, useState } from "react";
import { boundaryLabel, formatTime, type BoundaryId, type Markers, type Skips } from "../../review/markers";
import { analyseMotion, markableBoundaries, type MotionAnalysis, type MotionSample } from "../../review/motion";
import { scanMotion } from "../../review/motionScan";
import { Badge, Icon, Notice } from "../../ui/common";

/** Scans are kept for this page visit only (per video), so returning to a review doesn't rescan. */
const scans = new Map<string, MotionSample[]>();

type Status = { kind: "idle" } | { kind: "scanning"; progress: number } | { kind: "error"; message: string } | { kind: "done" };

interface Props {
  videoUrl: string;
  markers: Markers;
  skips: Skips;
  time: number;
  duration: number | null;
  onSeek: (t: number) => void;
  /** Where each step ends as a fraction of the solve, from the solve's own turn counts (when its moves are known). */
  expected?: Partial<Record<BoundaryId, number>>;
  /** Fill empty marks; returns what happened for the message. */
  onFill: (suggestions: Markers) => { filled: number; conflicts: number };
}

export function SuggestCard(p: Props) {
  const [samples, setSamples] = useState<MotionSample[] | null>(() => scans.get(p.videoUrl) ?? null);
  const [status, setStatus] = useState<Status>(samples ? { kind: "done" } : { kind: "idle" });
  const [message, setMessage] = useState<string | null>(null);
  const scanVideo = useRef<HTMLVideoElement>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const targets = useMemo(() => markableBoundaries(p.skips), [p.skips]);
  const analysis = useMemo(() => (samples ? analyseMotion(samples, targets, p.expected) : null), [samples, targets, p.expected]);

  const start = async () => {
    setMessage(null);
    setStatus({ kind: "scanning", progress: 0 });
    // Wait for the scan <video> to render.
    await new Promise((r) => requestAnimationFrame(r));
    const v = scanVideo.current;
    if (!v) return;
    const ctrl = new AbortController();
    abort.current = ctrl;
    try {
      const s = await scanMotion(v, { signal: ctrl.signal, onProgress: (f) => setStatus({ kind: "scanning", progress: f }) });
      scans.set(p.videoUrl, s);
      setSamples(s);
      setStatus({ kind: "done" });
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") setStatus(samples ? { kind: "done" } : { kind: "idle" });
      else setStatus({ kind: "error", message: e instanceof Error ? e.message : "The scan failed." });
    } finally {
      abort.current = null;
    }
  };

  const suggestionCount = analysis ? targets.filter((b) => analysis.suggestions[b] !== undefined).length : 0;
  const emptyWithSuggestion = analysis ? targets.filter((b) => analysis.suggestions[b] !== undefined && p.markers[b] === undefined).length : 0;

  return (
    <div className="card suggest-card" data-testid="suggest-card">
      <div className="card-head">
        <h2>Suggested marks</h2>
        <Badge tone="warning">From motion only — check each one</Badge>
      </div>

      {status.kind === "scanning" ? (
        <div className="scan-row" role="status" aria-live="polite">
          <video ref={scanVideo} src={p.videoUrl} className="scan-preview" muted playsInline preload="auto" aria-hidden="true" />
          <div className="scan-progress">
            <span>Watching the video for movement… {Math.round(status.progress * 100)}%</span>
            <progress max={1} value={status.progress} aria-label="Scan progress" />
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => abort.current?.abort()}>
              Cancel
            </button>
          </div>
        </div>
      ) : !analysis ? (
        <>
          <p className="muted small">
            Scans this video on your device for where movement starts, stops and briefly pauses, then suggests a time for each mark. It can't see the cube, so a pause might be a regrip: you check and adjust every suggestion.
          </p>
          <button type="button" className="btn btn-primary" onClick={() => void start()} data-testid="suggest-scan">
            <Icon name="target" /> Suggest marks
          </button>
        </>
      ) : null}

      {status.kind === "error" && (
        <Notice tone="mistake" title="Couldn't scan this video" role="alert">
          {status.message}
        </Notice>
      )}

      {analysis && status.kind !== "scanning" && (
        <>
          <MotionStrip analysis={analysis} duration={p.duration ?? analysis.profile.at(-1)?.t ?? 0} time={p.time} onSeek={p.onSeek} />
          {analysis.problem ? (
            <Notice tone="warning" title="No suggestions" role="status">
              {analysis.problem} You can still mark everything by hand.
            </Notice>
          ) : (
            <>
              <p className="small">
                Movement from <strong className="mono">{formatTime(analysis.solve!.start)}</strong> to <strong className="mono">{formatTime(analysis.solve!.end)}</strong>, with {analysis.pauses.length} short {analysis.pauses.length === 1 ? "pause" : "pauses"}. Each step is matched to a pause near where {p.expected ? "your solution's turn counts put its end" : "that step usually ends"}.
              </p>
              <ol className="suggest-list" data-testid="suggest-list">
                {targets.map((b) => {
                  const t = analysis.suggestions[b];
                  const marked = p.markers[b];
                  return (
                    <li key={b} data-boundary={b} data-time={t ?? ""}>
                      <span className="suggest-label">{boundaryLabel(b)}</span>
                      {t === undefined ? (
                        <span className="muted small">no clear pause</span>
                      ) : (
                        <span className="suggest-time">
                          <button type="button" className="btn btn-ghost btn-sm mono" onClick={() => p.onSeek(t)} aria-label={`Go to suggested ${boundaryLabel(b)} at ${formatTime(t)}`}>
                            ≈ {formatTime(t)}
                          </button>
                          {marked !== undefined && <span className="muted small">marked {formatTime(marked)}</span>}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ol>
              {message && (
                <Notice tone="info" role="status">
                  {message}
                </Notice>
              )}
              <div className="row-actions">
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={emptyWithSuggestion === 0}
                  onClick={() => {
                    const r = p.onFill(analysis.suggestions);
                    setMessage(
                      `${r.filled} ${r.filled === 1 ? "mark" : "marks"} filled in — they're labelled “Suggested” until you keep or change them.` +
                        (r.conflicts ? ` ${r.conflicts} left out because they'd clash with marks you made.` : ""),
                    );
                  }}
                  data-testid="suggest-fill"
                >
                  {emptyWithSuggestion === 0 ? (suggestionCount ? "All suggested marks are set" : "Nothing to fill") : `Fill ${emptyWithSuggestion} empty ${emptyWithSuggestion === 1 ? "mark" : "marks"}`}
                </button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => void start()}>
                  Scan again
                </button>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

/** Motion over the whole clip: shaded solve, pause bands, playhead. Click to seek. */
function MotionStrip({ analysis, duration, time, onSeek }: { analysis: MotionAnalysis; duration: number; time: number; onSeek: (t: number) => void }) {
  const W = 600;
  const H = 56;
  const max = Math.max(analysis.threshold * 2, ...analysis.profile.map((s) => s.e)) || 1;
  const x = (t: number) => (duration > 0 ? (t / duration) * W : 0);
  const y = (e: number) => H - 2 - (Math.min(e, max) / max) * (H - 6);
  const line = analysis.profile.map((s, i) => `${i ? "L" : "M"}${x(s.t).toFixed(1)},${y(s.e).toFixed(1)}`).join("");
  return (
    <div className="motion-strip">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        aria-hidden="true"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          onSeek(((e.clientX - r.left) / r.width) * duration);
        }}
        data-testid="motion-strip"
      >
        {analysis.solve && <rect className="ms-solve" x={x(analysis.solve.start)} y={0} width={x(analysis.solve.end) - x(analysis.solve.start)} height={H} />}
        {analysis.pauses.map((p) => (
          <rect key={p.start} className="ms-pause" x={x(p.start)} y={0} width={Math.max(2, x(p.end) - x(p.start))} height={H} />
        ))}
        <path className="ms-line" d={line} vectorEffect="non-scaling-stroke" />
        <line className="ms-head" x1={x(time)} x2={x(time)} y1={0} y2={H} vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="ms-legend muted small">
        {analysis.solve && (
          <>
            <span><i className="ms-key ms-key-solve" /> solving</span>
            <span><i className="ms-key ms-key-pause" /> pause</span>
          </>
        )}
        <span>Line: amount of movement · click to jump</span>
      </div>
    </div>
  );
}
