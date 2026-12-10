import { useMemo } from "react";
import { capitalise, parseTops, type StickerColor } from "../cube/colors";
import { navigate } from "../state/router";
import { useStore } from "../state/store";
import type { TrainMode } from "../storage/model";
import { casesOf, getCase, type CaseSet } from "../training/cases";
import { Badge } from "../ui/common";
import { ChooseCases, type Probability } from "./trainer/ChooseCases";
import { RecognitionDrill } from "./trainer/RecognitionDrill";
import { TimedDrill } from "./trainer/TimedDrill";

/**
 * Trainer: first choose what to master (with past drill, recognition and
 * solve data on every case), then practise it. State lives in the URL so a
 * reload or a link from a suggestion lands in the same place:
 *   #/train?set=PLL&cases=PLL-T,PLL-Jb&mode=timed&prob=balanced&top=yellow,white&go=1
 * `top` lists the colours the cube may be held with on top (colour neutrality;
 * default yellow only).
 */
export function TrainerView({ params, active }: { params: URLSearchParams; active: boolean }) {
  const { data } = useStore();
  const set: CaseSet = params.get("set") === "OLL" ? "OLL" : "PLL";
  const mode: TrainMode = params.get("mode") === "recognition" ? "recognition" : "timed";
  const probability: Probability = params.get("prob") === "realistic" ? "realistic" : "balanced";
  const fromRule = params.get("from");
  const topParam = params.get("top");
  const tops = useMemo(() => parseTops(topParam), [topParam]);
  const neutral = tops.length > 1 || tops[0] !== "yellow";
  const selection = useMemo(() => {
    const ids = (params.get("cases") ?? "").split(",").filter((id) => getCase(id)?.set === set);
    return casesOf(set).map((c) => c.id).filter((id) => ids.includes(id));
  }, [params, set]);
  const canTrain = selection.length > (mode === "recognition" ? 1 : 0);
  const training = params.get("go") === "1" && canTrain;

  const go = (p: { set?: CaseSet; mode?: TrainMode; probability?: Probability; selection?: string[]; tops?: StickerColor[]; go?: boolean }, replace = true) => {
    const nextSel = p.selection ?? selection;
    const nextTops = p.tops ?? tops;
    navigate(
      "train",
      {
        set: p.set ?? set,
        mode: (p.mode ?? mode) === "recognition" ? "recognition" : undefined,
        prob: (p.probability ?? probability) === "realistic" ? "realistic" : undefined,
        top: nextTops.length === 1 && nextTops[0] === "yellow" ? undefined : nextTops.join(","),
        cases: nextSel.length ? nextSel.join(",") : undefined,
        from: fromRule ?? undefined,
        go: p.go ? "1" : undefined,
      },
      replace,
    );
  };

  const session = data.sessions.find((s) => s.id === data.activeSessionId) ?? null;

  return (
    <section className="view" aria-labelledby="train-title">
      <header className="view-header">
        <div>
          <h1 id="train-title">{training ? `${set} trainer` : "Trainer"}</h1>
          <p className="lede">
            {training
              ? mode === "timed"
                ? "Set up the case on your own cube, then time yourself. You decide whether each attempt was clean."
                : "Name each case as fast as you can. Your answer time is your recognition time."
              : "Choose which cases to master. Each case shows how you've done before — in drills, in recognition and in your reviewed solves."}
          </p>
        </div>
        <div className="row-actions">
          {fromRule && session?.origin.kind === "recommendation" && <Badge tone="selected">Opened from your suggested next step</Badge>}
          {training && (
            <button type="button" className="btn btn-secondary" onClick={() => go({ go: false }, false)} data-testid="change-cases">
              Change cases
            </button>
          )}
        </div>
      </header>

      {training ? (
        <>
          <p className="training-summary small" data-testid="training-summary">
            <Badge tone="neutral">{set}</Badge> <Badge tone="neutral">{mode === "timed" ? "Timed execution" : "Recognition"}</Badge>{" "}
            <Badge tone="neutral">{probability === "realistic" ? "Realistic frequency" : "Balanced"}</Badge>{" "}
            <Badge tone="neutral">{neutral ? `Top: ${tops.length === 6 ? "any colour" : tops.map(capitalise).join(", ")}` : "Yellow top"}</Badge>{" "}
            <span className="muted">
              {selection.length} case{selection.length === 1 ? "" : "s"}: {selection.map((id) => getCase(id)!.short).join(", ")}
            </span>
          </p>
          {mode === "timed" ? (
            <TimedDrill key={`${set}|${selection.join(",")}|${probability}|${tops.join(",")}`} selection={selection} probability={probability} tops={tops} active={active} />
          ) : (
            <RecognitionDrill key={`${set}|${selection.join(",")}|${probability}|${tops.join(",")}`} selection={selection} probability={probability} tops={tops} />
          )}
        </>
      ) : (
        <ChooseCases
          set={set}
          mode={mode}
          probability={probability}
          tops={tops}
          selection={selection}
          onChange={(p) => go(p)}
          onStart={() => go({ go: true }, false)}
        />
      )}
    </section>
  );
}
