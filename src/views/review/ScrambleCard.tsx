import { useEffect, useId, useMemo, useRef, useState } from "react";
import { checkScramble } from "../../review/scramble";
import { checkReading, type ReadingCheck } from "../../review/scanCheck";
import { applyToTypedText, readChars, readingToText, readText, type Resolution, type TextReading } from "../../review/scanText";
import { checkImageFile, scanImageFile } from "../../review/ocr/scanImage";
import { Badge } from "../../ui/common";
import { CubeNet } from "../../ui/CubeNet";
import { ScanReview } from "./ScanReview";

interface Review {
  reading: TextReading;
  check: ReadingCheck;
  imageUrl?: string;
}

/** Type in, paste, or scan (from a picture) the scramble of the solve being reviewed. */
export function ScrambleCard({ scramble, onSave }: { scramble: string | undefined; onSave: (s: string | undefined) => void }) {
  const [editing, setEditing] = useState(scramble === undefined);
  const [text, setText] = useState(scramble ?? "");
  const [err, setErr] = useState<string | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [scanning, setScanning] = useState(false);
  const id = useId();
  const saved = useMemo(() => (scramble ? checkScramble(scramble) : null), [scramble]);
  const urlRef = useRef<string | null>(null);

  const dropImage = () => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
  };
  useEffect(() => dropImage, []);

  /** Save `value`. Moves flagged by the reader or the checks are shown for a decision first, unless the person just made them. */
  const saveText = (value: string, decided = false) => {
    if (!value.trim()) {
      setErr(null);
      if (scramble !== undefined) onSave(undefined);
      setEditing(scramble === undefined);
      return;
    }
    if (!decided) {
      const reading = readText(value, "scramble");
      const check = checkReading(reading);
      const first = check.flags[0];
      if (first) {
        setErr(`Move ${first.index + 1}: ${first.reason}${check.flags.length > 1 ? ` (${check.flags.length} moves need a look.)` : ""}`);
        setReview({ reading, check });
        return;
      }
    }
    const c = checkScramble(value);
    if (!c.ok) {
      setErr(c.message);
      return;
    }
    setErr(null);
    setReview(null);
    setText(c.scramble);
    onSave(c.scramble);
    setEditing(false);
  };

  const onScanFile = async (file: File | undefined) => {
    if (!file) return;
    const ok = checkImageFile(file);
    if (!ok.ok) {
      setErr(ok.message);
      return;
    }
    dropImage();
    const url = URL.createObjectURL(file);
    urlRef.current = url;
    setErr(null);
    setScanning(true);
    try {
      const res = await scanImageFile(file);
      const reading = readChars(res.lines, "scramble", "scan");
      const check = checkReading(reading);
      if (res.reason) check.problems.unshift({ severity: "error", text: res.reason });
      setReview({ reading, check, imageUrl: url });
    } catch {
      dropImage();
      setErr("This image couldn't be read. Try a PNG or JPEG screenshot, or type the scramble.");
    } finally {
      setScanning(false);
    }
  };

  const onUse = (decisions: Map<number, Resolution>) => {
    if (!review) return;
    const next = review.reading.source === "typed" ? applyToTypedText(text, review.reading, decisions) : readingToText(review.reading, decisions);
    setText(next);
    setReview(null);
    dropImage();
    saveText(next, true);
  };

  return (
    <div className="card" data-testid="scramble-card">
      <div className="card-head">
        <h2 id={`${id}-title`}>Scramble</h2>
        {saved?.ok && !editing && <Badge tone="neutral">{saved.moves} moves</Badge>}
      </div>
      {editing ? (
        <>
        <form
          className="scramble-form"
          onSubmit={(e) => {
            e.preventDefault();
            saveText(text);
          }}
        >
          <label htmlFor={`${id}-input`} className="muted small">
            Type or paste the scramble you used, for example from your timer, or scan a screenshot of it. Optional.
          </label>
          <textarea
            id={`${id}-input`}
            className="mono scramble-input"
            rows={2}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="R U2 F' L D2 B …"
            spellCheck={false}
            autoCapitalize="characters"
            autoComplete="off"
            aria-invalid={Boolean(err)}
            aria-describedby={err ? `${id}-err` : undefined}
            data-testid="scramble-input"
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                saveText(text);
              }
            }}
          />
          {err && (
            <p id={`${id}-err`} className="field-error" role="alert">
              {err}
            </p>
          )}
          <div className="row-actions">
            <button type="submit" className="btn btn-primary btn-sm" data-testid="scramble-save">
              Save scramble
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
                data-testid="scramble-scan-input"
              />
            </label>
            {scramble !== undefined && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setText(scramble);
                  setErr(null);
                  setReview(null);
                  dropImage();
                  setEditing(false);
                }}
              >
                Cancel
              </button>
            )}
          </div>
        </form>
          {review && (
            <ScanReview
              reading={review.reading}
              check={review.check}
              imageUrl={review.imageUrl}
              useLabel={review.reading.source === "scan" ? "Use this scramble" : "Save with these decisions"}
              onUse={onUse}
              onCancel={() => {
                setReview(null);
                dropImage();
              }}
            />
          )}
        </>
      ) : saved?.ok ? (
        <>
          <p className="mono scramble-text" data-testid="scramble-text">
            {saved.scramble}
          </p>
          {saved.short && <p className="small warn-text">That's shorter than an official scramble (about 20 moves). Check nothing is missing.</p>}
          <CubeNet state={saved.state} label="The cube after this scramble, white on top and green in front" />
          <p className="muted small">After the scramble, held white on top and green in front as scrambles are applied. Check it matches your cube.</p>
          <div className="row-actions">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                setText(saved.scramble);
                setEditing(true);
              }}
              data-testid="scramble-edit"
            >
              Edit
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setText("");
                onSave(undefined);
                setEditing(true);
              }}
            >
              Remove
            </button>
          </div>
        </>
      ) : null}
    </div>
  );
}
