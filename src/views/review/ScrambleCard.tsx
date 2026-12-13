import { useId, useMemo, useState } from "react";
import { checkScramble } from "../../review/scramble";
import { Badge } from "../../ui/common";
import { CubeNet } from "../../ui/CubeNet";

/** Type in (or fix) the scramble of the solve being reviewed. */
export function ScrambleCard({ scramble, onSave }: { scramble: string | undefined; onSave: (s: string | undefined) => void }) {
  const [editing, setEditing] = useState(scramble === undefined);
  const [text, setText] = useState(scramble ?? "");
  const [err, setErr] = useState<string | null>(null);
  const id = useId();
  const saved = useMemo(() => (scramble ? checkScramble(scramble) : null), [scramble]);

  const save = () => {
    if (!text.trim()) {
      setErr(null);
      if (scramble !== undefined) onSave(undefined);
      setEditing(scramble === undefined);
      return;
    }
    const c = checkScramble(text);
    if (!c.ok) {
      setErr(c.message);
      return;
    }
    setErr(null);
    setText(c.scramble);
    onSave(c.scramble);
    setEditing(false);
  };

  return (
    <div className="card" data-testid="scramble-card">
      <div className="card-head">
        <h2 id={`${id}-title`}>Scramble</h2>
        {saved?.ok && !editing && <Badge tone="neutral">{saved.moves} moves</Badge>}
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
            Type or paste the scramble you used, for example from your timer. Optional.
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
                save();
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
            {scramble !== undefined && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setText(scramble);
                  setErr(null);
                  setEditing(false);
                }}
              >
                Cancel
              </button>
            )}
          </div>
        </form>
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
