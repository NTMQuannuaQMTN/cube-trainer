import { useMemo } from "react";
import { recommend, RULE_DESCRIPTIONS, type CoachAction, type Confidence, type Recommendation } from "../coach/rules";
import { navigate } from "../state/router";
import { useStore } from "../state/store";
import { Badge, Icon, Notice } from "../ui/common";

const CONFIDENCE: Record<Confidence, { tone: "warning" | "info" | "success"; label: string }> = {
  insufficient: { tone: "warning", label: "Not enough data yet" },
  tentative: { tone: "info", label: "Tentative" },
  moderate: { tone: "success", label: "Supported by several records" },
};

export function useActionRunner() {
  const { startSession } = useStore();
  return (rec: Recommendation) => runAction(rec.action, rec, startSession);
}

function runAction(action: CoachAction, rec: Recommendation, startSession: ReturnType<typeof useStore>["startSession"]) {
  switch (action.kind) {
    case "drill": {
      const reviewId = rec.observations.find((o) => o.ref.kind === "review")?.ref;
      startSession(
        { kind: "recommendation", ruleId: rec.ruleId, reviewId: reviewId && reviewId.kind === "review" ? reviewId.reviewId : null },
        action.caseIds,
        "timed",
      );
      navigate("train", { set: action.caseIds[0]?.startsWith("OLL-") ? "OLL" : "PLL", cases: action.caseIds.join(","), from: rec.ruleId, go: "1" });
      return;
    }
    case "review-interval":
      navigate("review", { id: action.reviewId, from: action.from, to: action.to });
      return;
    case "complete-review":
      navigate("review", { id: action.reviewId });
      return;
    case "record-solve":
      navigate("review", { new: "1" });
      return;
  }
}

function RecCard({ rec, primary }: { rec: Recommendation; primary?: boolean }) {
  const run = useActionRunner();
  const conf = CONFIDENCE[rec.confidence];
  return (
    <article className={`card rec-card ${primary ? "rec-primary" : ""}`} aria-labelledby={`rec-${rec.id}`} data-testid={primary ? "primary-rec" : "other-rec"} data-rule={rec.ruleId}>
      <div className="rec-head">
        {primary && <span className="eyebrow">Suggested next step</span>}
        <Badge tone={conf.tone}>{conf.label}</Badge>
      </div>
      <h2 id={`rec-${rec.id}`} className={primary ? "rec-focus" : "rec-focus-sm"}>
        {rec.focus}
      </h2>
      <p>{rec.explanation}</p>
      <div className="evidence">
        <h3>What this is based on</h3>
        {rec.observations.length ? (
          <ul>
            {rec.observations.map((o, i) => (
              <li key={i}>{o.text}</li>
            ))}
          </ul>
        ) : (
          <p className="muted">No records yet.</p>
        )}
        <p className="sample">
          <Icon name="info" size={15} /> Sample: {rec.sampleLabel}
        </p>
      </div>
      {rec.caveat && <p className="caveat">{rec.caveat}</p>}
      <button type="button" className={`btn ${primary ? "btn-primary btn-lg" : "btn-secondary"}`} onClick={() => run(rec)} data-testid={primary ? "primary-action" : undefined}>
        {rec.action.label} <span aria-hidden="true">→</span>
      </button>
    </article>
  );
}

export function NextStepView() {
  const { data, mode, enterDemo } = useStore();
  const result = useMemo(() => recommend(data.reviews, data.attempts), [data.reviews, data.attempts]);
  const [primary, ...others] = result.recommendations;

  return (
    <section className="view" aria-labelledby="next-title">
      <header className="view-header">
        <div>
          <h1 id="next-title">Suggested next step</h1>
          <p className="lede">
            <Badge tone="neutral">Rule-based coaching</Badge> A few transparent rules applied to the records saved on this device. No AI model looks at your video, and nothing is sent anywhere.
          </p>
        </div>
      </header>

      {mode === "demo" && (
        <Notice tone="info" title="Based on sample data">
          These suggestions use the demo records, not your own solves.
        </Notice>
      )}

      <div className="next-layout">
        <div>
          {primary && <RecCard rec={primary} primary />}
          {result.notes.map((n) => (
            <Notice key={n} tone="info">
              {n}
            </Notice>
          ))}
          {primary?.ruleId === "start-with-a-solve" && mode === "user" && (
            <div className="card">
              <h2>Want to look around first?</h2>
              <p>Load sample records to see how suggestions, drills and history work. They're kept separate from your own data, and there's no video in the demo.</p>
              <div className="row-actions">
                <button type="button" className="btn btn-secondary" onClick={enterDemo}>
                  Try demo data
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => navigate("train")}>
                  Open the trainer
                </button>
              </div>
            </div>
          )}
        </div>
        <div>
          {others.length > 0 && (
            <div className="others">
              <h2 className="section-title">Also considered</h2>
              {others.map((r) => (
                <RecCard key={r.id} rec={r} />
              ))}
            </div>
          )}
          <details className="card how">
            <summary>How these suggestions are made</summary>
            <ul>
              {RULE_DESCRIPTIONS.map((r) => (
                <li key={r.id}>{r.text}</li>
              ))}
            </ul>
            <p className="muted small">
              Drill-timer times and solve phase times are kept apart: a drill starts from a known case, so the two aren't directly comparable. Suggestions never claim that practice caused a change in your solve times.
            </p>
          </details>
        </div>
      </div>
    </section>
  );
}
