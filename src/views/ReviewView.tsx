import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type CSSProperties } from "react";
import {
  applySkipChange,
  BOUNDARIES,
  boundaryLabel,
  compareVideoMeta,
  computeBreakdown,
  derivedBoundaries,
  effectiveTimes,
  formatDuration,
  formatTime,
  nextBoundaryToMark,
  parseTimeInput,
  validateAll,
  validateMarker,
  type BoundaryId,
  type MetaComparison,
  type Skips,
  type StageValue,
  type VideoMeta,
} from "../review/markers";
import { navigate } from "../state/router";
import { useStore } from "../state/store";
import { probeVideoDuration, useAttachedVideo } from "../state/video";
import { newId, type SolveReview } from "../storage/model";
import { casesByGroup, labelText, type CaseLabel, type CaseSet } from "../training/cases";
import { Badge, fmtDate, Icon, Notice } from "../ui/common";
import { isInteractiveTarget } from "../timer/timerMachine";
import { ScrambleCard } from "./review/ScrambleCard";
import { SuggestCard } from "./review/SuggestCard";
import { SolveSummaryCard } from "./review/SolveSummaryCard";
import { buildSolveSummary } from "../review/solveSummary";
import { fillFromSuggestions } from "../review/motion";
import { checkScramble } from "../review/scramble";
import { mergeMoveMarks, moveFractions, readSolution } from "../review/solveState";
import { SolutionCard } from "./review/SolutionCard";
import { checkVideoFile, formatMiB, MAX_VIDEO_BYTES } from "../review/videoFile";

const SPEEDS = [0.25, 0.5, 0.75, 1, 1.5, 2];

function fileMeta(file: File, durationSec: number): VideoMeta {
  return { name: file.name, size: file.size, lastModified: file.lastModified, type: file.type, durationSec };
}

const fmtBytes = (n: number) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} kB`);

interface Pending {
  url: string;
  meta: VideoMeta;
  reviewId: string;
  comparison: MetaComparison;
}

export function ReviewView({ params, active }: { params: URLSearchParams; active: boolean }) {
  const { data, update, mode, enterDemo } = useStore();
  const { attached, attach, detach } = useAttachedVideo();
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [showPicker, setShowPicker] = useState(false);

  // Route parameters: ?id= selects a review, ?new=1 opens the picker.
  const routeId = params.get("id");
  const wantsNew = params.get("new") === "1";
  useEffect(() => {
    if (routeId && routeId !== data.activeReviewId && data.reviews.some((r) => r.id === routeId)) {
      update((d) => ({ ...d, activeReviewId: routeId }));
    }
  }, [routeId, data.activeReviewId, data.reviews, update]);
  useEffect(() => setShowPicker(wantsNew), [wantsNew]);

  const review = showPicker ? null : (data.reviews.find((r) => r.id === data.activeReviewId) ?? null);
  const videoForReview = attached && review && attached.reviewId === review.id ? attached : null;

  const patchReview = useCallback(
    (id: string, fn: (r: SolveReview) => SolveReview) =>
      update((d) => ({ ...d, reviews: d.reviews.map((r) => (r.id === id ? { ...fn(r), updatedAt: Date.now() } : r)) })),
    [update],
  );

  const createReviewFor = useCallback(
    (url: string, meta: VideoMeta) => {
      const r: SolveReview = {
        id: newId("review"),
        createdAt: Date.now(),
        updatedAt: Date.now(),
        video: meta,
        markers: {},
        skips: { oll: false, pll: false },
        oll: { kind: "unknown" },
        pll: { kind: "unknown" },
        confirmedAt: null,
        sample: false,
      };
      update((d) => ({ ...d, reviews: [...d.reviews, r], activeReviewId: r.id }));
      attach({ reviewId: r.id, url, meta });
      setShowPicker(false);
      if (wantsNew) navigate("review", { id: r.id }, true);
    },
    [update, attach, wantsNew],
  );

  const onFile = useCallback(
    async (e: ChangeEvent<HTMLInputElement>, purpose: "new" | "reattach") => {
      const file = e.target.files?.[0];
      e.target.value = ""; // allow choosing the same file again
      if (!file) return;
      setLoadError(null);
      setPending(null);
      // Type and size are checked before anything is read: no object URL, no partial processing.
      const check = checkVideoFile(file);
      if (!check.ok) {
        setLoadError(check.message);
        return;
      }
      const url = URL.createObjectURL(file);
      setLoading(true);
      let duration: number;
      try {
        duration = await probeVideoDuration(url);
      } catch (err) {
        URL.revokeObjectURL(url);
        setLoading(false);
        setLoadError(err instanceof Error ? err.message : "Couldn't read this video.");
        return;
      }
      setLoading(false);
      const meta = fileMeta(file, duration);
      if (purpose === "reattach" && review?.video) {
        const comparison = compareVideoMeta(review.video, meta);
        if (comparison.verdict === "match") attach({ reviewId: review.id, url, meta });
        else setPending({ url, meta, reviewId: review.id, comparison });
        return;
      }
      createReviewFor(url, meta);
    },
    [review, attach, createReviewFor],
  );

  const reviewsSorted = [...data.reviews].sort((a, b) => b.createdAt - a.createdAt);

  return (
    <section className="view" aria-labelledby="review-title">
      <header className="view-header">
        <div>
          <h1 id="review-title">Review a solve</h1>
          <p className="lede">Mark phase boundaries while you watch, or start from suggestions found in the video's movement. All times are estimates for you to check.</p>
        </div>
        {review && (
          <button type="button" className="btn btn-secondary" onClick={() => navigate("review", { new: "1" })}>
            <Icon name="video" /> New review
          </button>
        )}
      </header>

      {loadError && (
        <Notice tone="mistake" title="Video not opened" role="alert">
          {loadError}
        </Notice>
      )}

      {!review && (
        <div className="grid-2">
          <div className="card card-hero">
            <h2>Open a solve video</h2>
            <p>Choose a recording of one of your solves. It plays from this device only — it's never uploaded, copied into browser storage, or sent anywhere.</p>
            <label className="btn btn-primary file-btn">
              <Icon name="video" /> {loading ? "Reading video…" : "Choose video file"}
              <input type="file" accept="video/*" className="visually-hidden" onChange={(e) => void onFile(e, "new")} disabled={loading} data-testid="new-video-input" />
            </label>
            <p className="muted small">Tip: a phone video filmed from the front works well. Most MP4 (H.264) and WebM files play in current browsers. Files up to {formatMiB(MAX_VIDEO_BYTES)}.</p>
            {mode === "user" && data.reviews.length === 0 && (
              <p className="small">
                Just exploring?{" "}
                <button type="button" className="link-btn" onClick={enterDemo}>
                  Try demo data
                </button>{" "}
                (sample records, no video).
              </p>
            )}
          </div>
          <SavedReviews reviews={reviewsSorted} attachedId={attached?.reviewId ?? null} onDelete={(id) => {
            if (attached?.reviewId === id) detach();
            update((d) => ({ ...d, reviews: d.reviews.filter((r) => r.id !== id), activeReviewId: d.activeReviewId === id ? null : d.activeReviewId }));
          }} />
        </div>
      )}

      {review && (
        <ActiveReview
          key={review.id}
          review={review}
          video={videoForReview}
          active={active}
          params={params}
          loading={loading}
          pending={pending}
          onReattachFile={(e) => void onFile(e, "reattach")}
          onAcceptPending={() => {
            if (!pending) return;
            attach({ reviewId: pending.reviewId, url: pending.url, meta: pending.meta });
            patchReview(pending.reviewId, (r) => ({ ...r, video: pending.meta }));
            setPending(null);
          }}
          onPendingAsNew={() => {
            if (!pending) return;
            const p = pending;
            setPending(null);
            createReviewFor(p.url, p.meta);
          }}
          onCancelPending={() => {
            if (pending) URL.revokeObjectURL(pending.url);
            setPending(null);
          }}
          patch={(fn) => patchReview(review.id, fn)}
        />
      )}

      {review && (
        <details className="card saved-details">
          <summary>All reviews ({data.reviews.length})</summary>
          <SavedReviews reviews={reviewsSorted} attachedId={attached?.reviewId ?? null} bare onDelete={(id) => {
            if (attached?.reviewId === id) detach();
            update((d) => ({ ...d, reviews: d.reviews.filter((r) => r.id !== id), activeReviewId: d.activeReviewId === id ? null : d.activeReviewId }));
          }} />
        </details>
      )}
    </section>
  );
}

function SavedReviews({ reviews, attachedId, onDelete, bare }: { reviews: SolveReview[]; attachedId: string | null; onDelete: (id: string) => void; bare?: boolean }) {
  const [confirming, setConfirming] = useState<string | null>(null);
  const body = (
    <>
      {!bare && <h2>Saved reviews</h2>}
      {reviews.length === 0 ? (
        <p className="muted">No saved reviews yet.</p>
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
                    {b.complete ? <Badge tone="success">Total {formatDuration(b.total.value!)}</Badge> : <Badge tone="warning">Incomplete</Badge>}
                    <Badge tone="neutral">OLL: {labelText(r.oll, "OLL")}</Badge>
                    <Badge tone="neutral">PLL: {labelText(r.pll, "PLL")}</Badge>
                    {attachedId === r.id && <Badge tone="selected">Video attached</Badge>}
                  </div>
                  {r.scramble && (
                    <div className="mono small muted row-scramble" title={r.scramble}>
                      {r.scramble}
                    </div>
                  )}
                </div>
                <div className="row-actions">
                  {confirming === r.id ? (
                    <>
                      <button type="button" className="btn btn-danger btn-sm" onClick={() => onDelete(r.id)}>
                        Delete review
                      </button>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirming(null)}>
                        Keep
                      </button>
                    </>
                  ) : (
                    <>
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => navigate("review", { id: r.id })}>
                        Open
                      </button>
                      <button type="button" className="btn btn-ghost btn-sm" aria-label={`Delete review from ${fmtDate(r.createdAt)}`} onClick={() => setConfirming(r.id)}>
                        <Icon name="trash" />
                      </button>
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
  return bare ? body : <div className="card">{body}</div>;
}

interface ActiveProps {
  review: SolveReview;
  video: { url: string; meta: VideoMeta } | null;
  active: boolean;
  params: URLSearchParams;
  loading: boolean;
  pending: Pending | null;
  onReattachFile: (e: ChangeEvent<HTMLInputElement>) => void;
  onAcceptPending: () => void;
  onPendingAsNew: () => void;
  onCancelPending: () => void;
  patch: (fn: (r: SolveReview) => SolveReview) => void;
}

function ActiveReview(p: ActiveProps) {
  const { review, video, patch } = p;
  const { data } = useStore();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState(1);
  const [message, setMessage] = useState<{ tone: "mistake" | "success" | "info"; text: string } | null>(null);
  const [includePairs, setIncludePairs] = useState(true);
  /** Width ÷ height of the video as displayed (portrait clips are < 1). */
  const [aspect, setAspect] = useState(16 / 9);
  const stopAt = useRef<number | null>(null);
  const duration = video?.meta.durationSec ?? review.video?.durationSec ?? null;
  const breakdown = useMemo(() => computeBreakdown(review.markers, review.skips), [review.markers, review.skips]);
  const times = effectiveTimes(review.markers, review.skips);
  const derived = derivedBoundaries(review.skips);
  const integrity = useMemo(() => validateAll(review.markers, review.skips, duration), [review.markers, review.skips, duration]);
  const summary = useMemo(() => buildSolveSummary(review, data.reviews), [review, data.reviews]);
  const scrambleState = useMemo(() => {
    const c = review.scramble ? checkScramble(review.scramble) : null;
    return c?.ok ? c.state : null;
  }, [review.scramble]);
  const reading = useMemo(() => readSolution(scrambleState, review.solution), [scrambleState, review.solution]);
  /** Untimed but complete moves still say how the solve divides up: steer motion suggestions with them. */
  const expected = useMemo(() => {
    if (reading.kind !== "traced" || reading.timed > 0 || !reading.trace.solvedAtEnd) return undefined;
    const f = moveFractions(reading.trace);
    return Object.keys(f).length ? f : undefined;
  }, [reading]);

  // Smooth current-time display while playing; also stops interval playback.
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const loop = () => {
      const v = videoRef.current;
      if (v) {
        if (stopAt.current !== null && v.currentTime >= stopAt.current) {
          v.pause();
          v.currentTime = stopAt.current;
          stopAt.current = null;
        }
        setTime(v.currentTime);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  const seek = useCallback((t: number) => {
    const v = videoRef.current;
    if (!v) return;
    const clamped = Math.min(Math.max(0, t), Number.isFinite(v.duration) ? v.duration : t);
    v.currentTime = clamped;
    setTime(clamped);
  }, []);
  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) void v.play().catch(() => setMessage({ tone: "mistake", text: "The browser refused to play the video." }));
    else v.pause();
  }, []);

  // Review keyboard shortcuts (only when this view is visible and focus isn't in a control).
  useEffect(() => {
    if (!p.active || !video) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || isInteractiveTarget(e.target) || document.querySelector("dialog[open]")) return;
      const v = videoRef.current;
      if (!v) return;
      const actions: Record<string, () => void> = {
        k: togglePlay,
        " ": togglePlay,
        j: () => seek(v.currentTime - 1),
        l: () => seek(v.currentTime + 1),
        ",": () => seek(v.currentTime - 0.1),
        ".": () => seek(v.currentTime + 0.1),
        ArrowLeft: () => seek(v.currentTime - 0.1),
        ArrowRight: () => seek(v.currentTime + 0.1),
      };
      const fn = actions[e.key.length === 1 ? e.key.toLowerCase() : e.key];
      if (fn) {
        e.preventDefault();
        if (!e.repeat || e.key !== " ") fn();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [p.active, video, togglePlay, seek]);

  // Leaving the view pauses playback.
  useEffect(() => {
    if (!p.active) videoRef.current?.pause();
  }, [p.active]);

  // Interval requested by a recommendation: ?from=cross&to=f2l
  const from = p.params.get("from") as BoundaryId | null;
  const to = p.params.get("to") as BoundaryId | null;
  const interval = from && to && times[from] !== undefined && times[to] !== undefined ? { from, to, a: times[from]!, b: times[to]! } : null;
  const intervalSeekedRef = useRef(false);
  useEffect(() => {
    if (interval && video && !intervalSeekedRef.current) {
      intervalSeekedRef.current = true;
      const v = videoRef.current;
      if (v) {
        const go = () => seek(interval.a);
        if (v.readyState >= 1) go();
        else v.addEventListener("loadedmetadata", go, { once: true });
      }
    }
  }, [interval, video, seek]);

  /** Remove ids from the "still a suggestion" list (they've been kept, changed or removed). */
  const unflag = (r: SolveReview, ids: BoundaryId[]): SolveReview => {
    if (!r.autoMarks) return r;
    const left = r.autoMarks.filter((b) => !ids.includes(b) && r.markers[b] !== undefined);
    const { autoMarks: _old, ...rest } = r;
    return left.length ? { ...rest, autoMarks: left } : rest;
  };
  const fillSuggestions = (suggestions: typeof review.markers) => {
    const res = fillFromSuggestions(review.markers, review.skips, suggestions, duration);
    if (res.filled.length) {
      patch((r) => ({ ...r, markers: res.markers, autoMarks: [...new Set([...(r.autoMarks ?? []), ...res.filled])], confirmedAt: null }));
    }
    return { filled: res.filled.length, conflicts: res.conflicts.length };
  };

  const setMarker = (id: BoundaryId, t: number) => {
    const err = validateMarker(review.markers, review.skips, id, t, duration);
    if (err) {
      setMessage({ tone: "mistake", text: err });
      return false;
    }
    const rounded = Math.round(t * 1000) / 1000;
    patch((r) => unflag({ ...r, markers: { ...r.markers, [id]: rounded }, confirmedAt: null }, [id]));
    setMessage({ tone: "success", text: `${boundaryLabel(id)} marked at ${formatTime(rounded)}.` });
    return true;
  };
  const removeMarker = (id: BoundaryId) => {
    patch((r) => {
      const m = { ...r.markers };
      delete m[id];
      return unflag({ ...r, markers: m, confirmedAt: null }, [id]);
    });
    setMessage({ tone: "info", text: `${boundaryLabel(id)} removed.` });
  };
  const setSkips = (skips: Skips) => {
    const after = applySkipChange(review.markers, skips);
    const dropped = (Object.keys(review.markers) as BoundaryId[]).filter((id) => after[id] === undefined);
    if (dropped.length) {
      setMessage({ tone: "info", text: `${dropped.map(boundaryLabel).join(", ")} mark removed: it now equals the previous boundary because the stage is skipped.` });
    }
    patch((r) => unflag({
      ...r,
      skips,
      markers: applySkipChange(r.markers, skips),
      oll: skips.oll ? { kind: "skip" } : r.oll.kind === "skip" ? { kind: "unknown" } : r.oll,
      pll: skips.pll ? { kind: "skip" } : r.pll.kind === "skip" ? { kind: "unknown" } : r.pll,
      confirmedAt: null,
    }, []));
  };
  const setLabel = (set: CaseSet, label: CaseLabel) => {
    const k = set === "OLL" ? "oll" : "pll";
    if (label.kind === "skip") {
      setSkips({ ...review.skips, [k]: true });
      return;
    }
    patch((r) => {
      const skips = r.skips[k] ? { ...r.skips, [k]: false } : r.skips;
      return { ...r, skips, [k]: label, confirmedAt: null };
    });
  };

  /** Put what the moves show into the review: marks (when timed), skips and the OLL/PLL cases. */
  const applyFromMoves = ({ marks: withMarks, cases }: { marks: boolean; cases: boolean }): string | null => {
    if (reading.kind !== "traced") return "These moves can't be followed.";
    const m = reading.marks;
    const pick = (detected: CaseLabel, current: CaseLabel): CaseLabel =>
      !cases || detected.kind === "unknown" ? current : detected;
    const skips: Skips = withMarks
      ? m.skips
      : {
          oll: m.oll.kind === "unknown" ? review.skips.oll : m.oll.kind === "skip",
          pll: m.pll.kind === "unknown" ? review.skips.pll : m.pll.kind === "skip",
        };
    const markers = withMarks ? mergeMoveMarks(review.markers, m) : applySkipChange(review.markers, skips);
    const errors = validateAll(markers, skips, duration);
    if (errors.length) return `Not applied: ${errors[0]}`;
    const label = (set: "oll" | "pll", detected: CaseLabel): CaseLabel => {
      if (skips[set]) return { kind: "skip" };
      const l = pick(detected, review[set]);
      return l.kind === "skip" ? { kind: "unknown" } : l;
    };
    patch((r) => unflag({
      ...r,
      markers,
      skips,
      oll: label("oll", m.oll),
      pll: label("pll", m.pll),
      confirmedAt: null,
    }, withMarks ? (Object.keys(m.markers) as BoundaryId[]) : []));
    return null;
  };

  const next = nextBoundaryToMark(review.markers, review.skips, includePairs);

  return (
    <div className="review-layout">
      <div className="review-main">
        {video ? (
          <div className="card player-card">
            <div className="video-frame" style={{ "--ar": aspect } as CSSProperties} data-orientation={aspect < 1 ? "portrait" : "landscape"}>
              <video
                ref={videoRef}
                src={video.url}
                preload="metadata"
                playsInline
                onLoadedMetadata={(e) => {
                  const v = e.currentTarget;
                  if (v.videoWidth > 0 && v.videoHeight > 0) setAspect(v.videoWidth / v.videoHeight);
                }}
                onPlay={() => setPlaying(true)}
                onPause={() => {
                  setPlaying(false);
                  if (videoRef.current) setTime(videoRef.current.currentTime);
                }}
                onSeeked={() => videoRef.current && setTime(videoRef.current.currentTime)}
                onTimeUpdate={() => !playing && videoRef.current && setTime(videoRef.current.currentTime)}
                onRateChange={() => videoRef.current && setRate(videoRef.current.playbackRate)}
                aria-label={`Solve video ${video.meta.name}`}
                data-testid="review-video"
              />
            </div>
            <Timeline time={time} duration={duration ?? 0} times={times} derived={derived} onSeek={seek} interval={interval} />
            <div className="controls-row">
              <button type="button" className="btn btn-primary" onClick={togglePlay} aria-label={playing ? "Pause video" : "Play video"}>
                <Icon name={playing ? "pause" : "play"} /> {playing ? "Pause" : "Play"}
              </button>
              <span className="time-readout" aria-live="off" data-testid="current-time">
                {formatTime(time)} <span className="muted">/ {duration !== null ? formatTime(duration) : "–"}</span>
              </span>
              <label className="inline-field">
                <span>Speed</span>
                <select
                  value={rate}
                  onChange={(e) => {
                    const r = Number(e.target.value);
                    if (videoRef.current) videoRef.current.playbackRate = r;
                    setRate(r);
                  }}
                >
                  {SPEEDS.map((s) => (
                    <option key={s} value={s}>
                      {s}×
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="controls-row" role="group" aria-label="Step through the video">
              {[-1, -0.1, 0.1, 1].map((d) => (
                <button key={d} type="button" className="btn btn-ghost btn-sm" onClick={() => seek(time + d)} aria-label={`${d < 0 ? "Back" : "Forward"} ${Math.abs(d)} second${Math.abs(d) === 1 ? "" : "s"}`}>
                  {d < 0 ? "−" : "+"}
                  {Math.abs(d)} s
                </button>
              ))}
              <span className="muted small">Steps are time-based, not exact frames.</span>
            </div>
            {interval && (
              <div className="interval-bar">
                <span>
                  <Icon name="target" /> Suggested section: {boundaryLabel(interval.from)} ({formatTime(interval.a)}) → {boundaryLabel(interval.to)} ({formatTime(interval.b)})
                </span>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    seek(interval.a);
                    stopAt.current = interval.b;
                    void videoRef.current?.play();
                  }}
                >
                  <Icon name="play" /> Play this section
                </button>
              </div>
            )}
            <p className="muted small shortcuts">
              Keys (when not typing): <kbd>K</kbd>/<kbd>Space</kbd> play/pause · <kbd>J</kbd>/<kbd>L</kbd> ∓1 s · <kbd>,</kbd>/<kbd>.</kbd> or <kbd>←</kbd>/<kbd>→</kbd> ∓0.1 s
            </p>
          </div>
        ) : null}
        {video ? (
          <SuggestCard videoUrl={video.url} markers={review.markers} skips={review.skips} time={time} duration={duration} onSeek={seek} onFill={fillSuggestions} expected={expected} />
        ) : review.sample ? (
          <div className="card no-video">
            <Badge tone="info">Sample review</Badge>
            <h2>No video footage attached</h2>
            <p>This is demo data: the marks below are sample values, not an analysis of a real video. Exit the demo to review your own solve.</p>
          </div>
        ) : (
          <div className="card no-video">
            <Badge tone="warning">Video not attached</Badge>
            <h2>Reselect the video to resume playback</h2>
            <p>
              Your marks are saved, but the video itself is never stored. Choose the same file again
              {review.video && (
                <>
                  : <strong>{review.video.name}</strong> ({fmtBytes(review.video.size)}
                  {review.video.durationSec ? `, ${formatTime(review.video.durationSec)}` : ""})
                </>
              )}
              . Its details are checked before your marks are reattached.
            </p>
            {p.pending ? (
              <div className="pending-box" role="alert">
                <strong>{p.pending.comparison.verdict === "mismatch" ? "This doesn't look like the same video." : "This file looks similar but not identical."}</strong>
                <ul>
                  {p.pending.comparison.differences.map((d) => (
                    <li key={d}>{d}</li>
                  ))}
                </ul>
                <div className="row-actions">
                  {p.pending.comparison.verdict === "probable" && (
                    <button type="button" className="btn btn-primary btn-sm" onClick={p.onAcceptPending}>
                      Attach anyway
                    </button>
                  )}
                  <button type="button" className="btn btn-secondary btn-sm" onClick={p.onPendingAsNew}>
                    Start a new review with this file
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={p.onCancelPending}>
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <label className="btn btn-primary file-btn">
                <Icon name="video" /> {p.loading ? "Reading video…" : "Reselect video"}
                <input type="file" accept="video/*" className="visually-hidden" onChange={p.onReattachFile} disabled={p.loading} data-testid="reattach-video-input" />
              </label>
            )}
          </div>
        )}
      </div>

      <div className="review-breakdown">
        <SolveSummaryCard
          summary={summary}
          review={review}
          drills={{ attempts: data.attempts, recognition: data.recognition }}
          onPlaySection={
            video
              ? (from, to) => {
                  const a = times[from];
                  const b = times[to];
                  if (a === undefined || b === undefined) return;
                  seek(a);
                  stopAt.current = b;
                  void videoRef.current?.play();
                  videoRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
                }
              : undefined
          }
          onDrill={(caseId) => navigate("train", { set: caseId.startsWith("OLL-") ? "OLL" : "PLL", cases: caseId, go: "1" })}
          onIdentifyCase={(phase) => document.getElementById(`${phase}-select`)?.focus()}
        />
        <BreakdownCard review={review} breakdown={breakdown} />
      </div>

      <aside className="review-side">
        <ScrambleCard scramble={review.scramble} onSave={(s) => patch((r) => {
          const { scramble: _old, ...rest } = r;
          return s ? { ...rest, scramble: s } : rest;
        })} />
        <SolutionCard
          solution={review.solution}
          reading={reading}
          hasScramble={scrambleState !== null}
          scrambleState={scrambleState}
          markers={review.markers}
          oll={review.oll}
          pll={review.pll}
          onSave={(text) => patch((r) => {
            const { solution: _old, ...rest } = r;
            return text ? { ...rest, solution: text } : rest;
          })}
          onApply={applyFromMoves}
          onSeek={video ? seek : undefined}
        />
        <div className="card">
          <div className="card-head">
            <h2>Phase boundaries</h2>
            <Badge tone="info">You set these</Badge>
          </div>
          {message && (
            <Notice tone={message.tone} role={message.tone === "mistake" ? "alert" : "status"}>
              {message.text}
            </Notice>
          )}
          {integrity.length > 0 && (
            <Notice tone="warning" title="Some saved marks don't fit this video" role="alert">
              <ul>
                {integrity.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            </Notice>
          )}
          {video && next && (
            <button type="button" className="btn btn-primary btn-block mark-next" onClick={() => setMarker(next, videoRef.current?.currentTime ?? time)} data-testid="mark-next">
              <Icon name="flag" /> Mark “{boundaryLabel(next)}” at {formatTime(time)}
            </button>
          )}
          {video && (
            <label className="check-row small">
              <input type="checkbox" checked={includePairs} onChange={(e) => setIncludePairs(e.target.checked)} /> Include individual F2L pairs in “Mark next” (optional)
            </label>
          )}
          <ol className="marker-list">
            {BOUNDARIES.map((b) => (
              <MarkerRow
                key={b.id}
                id={b.id}
                label={b.label}
                optional={b.optional}
                value={review.markers[b.id]}
                derivedValue={derived.has(b.id) ? (times[b.id] ?? null) : undefined}
                derivedFrom={b.id === "oll" ? "F2L complete (OLL skipped)" : b.id === "end" ? "OLL complete (PLL skipped)" : ""}
                canMarkNow={Boolean(video)}
                now={time}
                onMarkNow={() => setMarker(b.id, videoRef.current?.currentTime ?? time)}
                onGoTo={video ? (t) => seek(t) : undefined}
                onSet={(t) => setMarker(b.id, t)}
                onRemove={() => removeMarker(b.id)}
                suggested={review.autoMarks?.includes(b.id) ?? false}
                onKeep={() => patch((r) => unflag(r, [b.id]))}
              />
            ))}
          </ol>
          <fieldset className="skips">
            <legend>Skipped stages</legend>
            <label className="check-row">
              <input type="checkbox" checked={review.skips.oll} onChange={(e) => setSkips({ ...review.skips, oll: e.target.checked })} /> OLL skip — OLL took no time
            </label>
            <label className="check-row">
              <input type="checkbox" checked={review.skips.pll} onChange={(e) => setSkips({ ...review.skips, pll: e.target.checked })} /> PLL skip — solved straight after OLL
            </label>
          </fieldset>
        </div>

        <div className="card">
          <h2>Cases in this solve</h2>
          <p className="muted small">Pick them yourself from the video. “Unknown” is fine if you can't tell. Every case has a drill in the trainer.</p>
          <CaseSelect set="OLL" value={review.oll} onChange={(l) => setLabel("OLL", l)} />
          <CaseSelect set="PLL" value={review.pll} onChange={(l) => setLabel("PLL", l)} />
        </div>

        <ConfirmCard review={review} breakdown={breakdown} onConfirm={() => patch((r) => ({ ...r, confirmedAt: Date.now() }))} />
      </aside>
    </div>
  );
}

function Timeline(props: {
  time: number;
  duration: number;
  times: Partial<Record<BoundaryId, number>>;
  derived: Set<BoundaryId>;
  onSeek: (t: number) => void;
  interval: { a: number; b: number } | null;
}) {
  const { time, duration, times, onSeek, interval } = props;
  const pct = (t: number) => (duration > 0 ? `${(t / duration) * 100}%` : "0%");
  const abbrev: Record<BoundaryId, string> = { start: "S", cross: "C", pair1: "1", pair2: "2", pair3: "3", f2l: "F", oll: "O", end: "E" };
  return (
    <div className="timeline">
      <div className="timeline-track" aria-hidden="true">
        {interval && <div className="timeline-interval" style={{ left: pct(interval.a), width: `calc(${pct(interval.b)} - ${pct(interval.a)})` }} />}
      </div>
      <input
        type="range"
        className="timeline-range"
        min={0}
        max={duration || 0}
        step={0.01}
        value={Math.min(time, duration || 0)}
        onChange={(e) => onSeek(Number(e.target.value))}
        aria-label="Seek"
        aria-valuetext={formatTime(time)}
      />
      <div className="timeline-marks">
        {(Object.entries(times) as [BoundaryId, number][])
          .filter(([id]) => !props.derived.has(id))
          .map(([id, t]) => (
            <button key={id} type="button" className="tick" style={{ left: pct(t) }} onClick={() => onSeek(t)} aria-label={`Go to ${boundaryLabel(id)} at ${formatTime(t)}`} title={`${boundaryLabel(id)} · ${formatTime(t)}`}>
              {abbrev[id]}
            </button>
          ))}
      </div>
    </div>
  );
}

function MarkerRow(props: {
  id: BoundaryId;
  label: string;
  optional: boolean;
  value: number | undefined;
  derivedValue: number | null | undefined;
  derivedFrom: string;
  canMarkNow: boolean;
  now: number;
  onMarkNow: () => void;
  onGoTo?: (t: number) => void;
  onSet: (t: number) => boolean;
  onRemove: () => void;
  suggested: boolean;
  onKeep: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const inputId = `edit-${props.id}`;

  if (props.derivedValue !== undefined) {
    return (
      <li className="marker-row derived" data-boundary={props.id}>
        <div className="marker-label">{props.label}</div>
        <div className="marker-value">
          <Badge tone="neutral">Same as {props.derivedFrom}</Badge>
          {props.derivedValue !== null && <span className="mono">{formatTime(props.derivedValue)}</span>}
        </div>
      </li>
    );
  }
  const marked = props.value !== undefined;
  return (
    <li className={`marker-row ${marked ? "is-marked" : ""} ${marked && props.suggested ? "is-suggested" : ""}`} data-boundary={props.id} data-suggested={marked && props.suggested ? "true" : undefined}>
      <div className="marker-label">
        {marked ? <Icon name="check" size={16} /> : <span className="dot" aria-hidden="true" />}
        <span>{props.label}</span>
        {props.optional && <span className="muted small">optional</span>}
        {marked && props.suggested && <Badge tone="warning">Suggested</Badge>}
      </div>
      {editing ? (
        <form
          className="marker-edit"
          onSubmit={(e) => {
            e.preventDefault();
            const t = parseTimeInput(text);
            if (t === null) {
              setErr("Use seconds (12.34) or m:ss.cc (0:12.34).");
              return;
            }
            if (props.onSet(t)) {
              setEditing(false);
              setErr(null);
            }
          }}
        >
          <label htmlFor={inputId} className="visually-hidden">
            Time for {props.label}
          </label>
          <input id={inputId} className="mono" value={text} onChange={(e) => setText(e.target.value)} autoFocus inputMode="decimal" placeholder="0:12.34" aria-invalid={Boolean(err)} />
          <button type="submit" className="btn btn-primary btn-sm">
            Save
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(false)}>
            Cancel
          </button>
          {err && (
            <p className="field-error" role="alert">
              {err}
            </p>
          )}
        </form>
      ) : (
        <div className="marker-value">
          <span className={marked ? "mono" : "muted"}>{marked ? formatTime(props.value!) : "Not marked"}</span>
          <div className="marker-actions">
            {props.canMarkNow && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={props.onMarkNow} aria-label={`Mark ${props.label} at ${formatTime(props.now)}`}>
                {marked ? "Re-mark" : "Mark"}
              </button>
            )}
            {marked && props.suggested && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={props.onKeep} aria-label={`Keep suggested time for ${props.label}`}>
                Keep
              </button>
            )}
            {marked && props.onGoTo && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => props.onGoTo!(props.value!)} aria-label={`Go to ${props.label}`}>
                Go to
              </button>
            )}
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setText(marked ? formatTime(props.value!) : "");
                setErr(null);
                setEditing(true);
              }}
              aria-label={`Edit time for ${props.label}`}
            >
              <Icon name="edit" size={15} />
            </button>
            {marked && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={props.onRemove} aria-label={`Remove ${props.label}`}>
                <Icon name="trash" size={15} />
              </button>
            )}
          </div>
        </div>
      )}
    </li>
  );
}

function StageCell({ v, total, missingText }: { v: StageValue; total: number | null; missingText: string }) {
  if (v.status === "skipped") return <span>0.00 s <Badge tone="neutral">skipped</Badge></span>;
  if (v.value === null) return <span className="muted">— {missingText}</span>;
  return (
    <span className="mono">
      {formatDuration(v.value)}
      {total ? <span className="muted"> · {Math.round((v.value / total) * 100)}%</span> : null}
    </span>
  );
}

function BreakdownCard({ review, breakdown: b }: { review: SolveReview; breakdown: ReturnType<typeof computeBreakdown> }) {
  const total = b.total.value;
  const need = (ids?: BoundaryId[]) => (ids && ids.length ? `needs ${ids.map(boundaryLabel).join(" + ")}` : "not available");
  return (
    <div className="card" aria-labelledby="breakdown-title">
      <div className="card-head">
        <h2 id="breakdown-title">Phase breakdown</h2>
        <Badge tone="warning">Estimates from your marks</Badge>
      </div>
      <p className="muted small">
        Calculated only from your marks. Accuracy depends on where you clicked and the video's frame rate. Suggested marks come from movement alone (the cube itself isn't recognised); marks from timed moves in the Solution card come from the cube's state. Recognition time is not separated from turning.
      </p>
      <table className="breakdown" data-testid="breakdown">
        <tbody>
          <tr>
            <th scope="row">Cross</th>
            <td><StageCell v={b.cross} total={total} missingText={need(b.cross.missing)} /></td>
          </tr>
          <tr>
            <th scope="row">F2L (total)</th>
            <td><StageCell v={b.f2l} total={total} missingText={need(b.f2l.missing)} /></td>
          </tr>
          {b.pairs.map((p, i) => (
            <tr key={i} className="sub">
              <th scope="row">Pair {i + 1}</th>
              <td>
                <StageCell v={p} total={null} missingText={p.missing?.length ? "unknown (pair boundaries not marked)" : "unknown"} />
              </td>
            </tr>
          ))}
          <tr>
            <th scope="row">OLL</th>
            <td><StageCell v={b.oll} total={total} missingText={need(b.oll.missing)} /></td>
          </tr>
          <tr>
            <th scope="row">PLL</th>
            <td><StageCell v={b.pll} total={total} missingText={need(b.pll.missing)} /></td>
          </tr>
          <tr className="total">
            <th scope="row">Total solve</th>
            <td>{total !== null ? <span className="mono">{formatDuration(total)}</span> : <span className="muted">— {need(b.total.missing)}</span>}</td>
          </tr>
          <tr>
            <th scope="row">PLL case</th>
            <td>{labelText(review.pll, "PLL")}</td>
          </tr>
          <tr>
            <th scope="row">OLL case</th>
            <td>{labelText(review.oll, "OLL")}</td>
          </tr>
          <tr>
            <th scope="row">Scramble</th>
            <td>{review.scramble ? <span className="mono breakdown-scramble">{review.scramble}</span> : <span className="muted">— not entered</span>}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function ConfirmCard({ review, breakdown, onConfirm }: { review: SolveReview; breakdown: ReturnType<typeof computeBreakdown>; onConfirm: () => void }) {
  if (!breakdown.complete) {
    return (
      <div className="card">
        <h2>Next</h2>
        <p>
          Still to mark: <strong>{breakdown.missingRequired.map(boundaryLabel).join(", ")}</strong>. Your progress is saved automatically.
        </p>
        <button type="button" className="btn btn-secondary btn-block" onClick={() => navigate("next")}>
          See suggested next step anyway
        </button>
      </div>
    );
  }
  return (
    <div className="card">
      <h2>Next</h2>
      {review.confirmedAt ? (
        <p>
          <Badge tone="success">Breakdown confirmed</Badge>
        </p>
      ) : (
        <p>Check the breakdown and PLL case, then confirm.</p>
      )}
      {review.autoMarks && review.autoMarks.length > 0 && (
        <p className="small warn-text" data-testid="unchecked-suggestions">
          {review.autoMarks.length} {review.autoMarks.length === 1 ? "mark is" : "marks are"} still unchecked suggestions: {review.autoMarks.map(boundaryLabel).join(", ")}.
        </p>
      )}
      <button
        type="button"
        className="btn btn-primary btn-block"
        onClick={() => {
          if (!review.confirmedAt) onConfirm();
          navigate("next");
        }}
        data-testid="confirm-review"
      >
        {review.confirmedAt ? "See suggested next step" : "Confirm & see next step"}
      </button>
    </div>
  );
}

function CaseSelect({ set, value, onChange }: { set: CaseSet; value: CaseLabel; onChange: (l: CaseLabel) => void }) {
  const id = `${set.toLowerCase()}-select`;
  const v = value.kind === "case" ? value.id : value.kind;
  return (
    <div className="field">
      <label htmlFor={id} className="field-label">
        {set} case
      </label>
      <select
        id={id}
        className="select-lg"
        value={v}
        onChange={(e) => {
          const x = e.target.value;
          onChange(x === "unknown" ? { kind: "unknown" } : x === "skip" ? { kind: "skip" } : { kind: "case", id: x });
        }}
      >
        <option value="unknown">Unknown</option>
        <option value="skip">{set} skip</option>
        {casesByGroup(set).map(({ group, cases }) => (
          <optgroup key={group.id} label={group.name}>
            {cases.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.nickname ? ` (${c.nickname})` : ""}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </div>
  );
}
