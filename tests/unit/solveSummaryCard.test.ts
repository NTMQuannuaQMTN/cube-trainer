/**
 * Server-renders the "Solve at a glance" card to check what it shows for
 * full, partial and empty data (no DOM needed).
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Markers } from "../../src/review/markers";
import { buildSolveSummary, type SummaryOptions } from "../../src/review/solveSummary";
import type { SolveReview } from "../../src/storage/model";
import { SolveSummaryCard } from "../../src/views/review/SolveSummaryCard";

function review(id: string, markers: Markers, extra: Partial<SolveReview> = {}): SolveReview {
  return {
    id, createdAt: 1000, updatedAt: 1000, video: null, markers, skips: { oll: false, pll: false },
    oll: { kind: "unknown" }, pll: { kind: "unknown" }, confirmedAt: null, sample: false, ...extra,
  };
}

const FULL: Markers = { start: 1, cross: 3, pair1: 4.5, pair2: 7, pair3: 9, f2l: 11, oll: 12.5, end: 15 };

function render(r: SolveReview, all: SolveReview[] = [r], opts?: SummaryOptions) {
  const summary = buildSolveSummary(r, all, opts);
  return renderToStaticMarkup(
    createElement(SolveSummaryCard, { summary, review: r, drills: { attempts: [], recognition: [] }, onPlaySection: () => {}, onDrill: () => {} }),
  );
}

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

describe("SolveSummaryCard", () => {
  it("full solve: bar, shares, slowest highlighted with advice, honest notes", () => {
    const html = render(review("r", FULL));
    const t = text(html);
    expect(t).toContain("14.00 s total");
    expect(html.match(/class="phase-block phase-(cross|f2l|oll|pll)/g)).toHaveLength(4);
    expect(html).toContain('class="phase-block phase-f2l is-slowest"');
    expect(html.match(/class="pair-tick"/g)).toHaveLength(3);
    expect(t).toContain("Slowest phase: F2L");
    expect(t).toContain("F2L took 8.00 s, 57% of the 14.00 s solve, the longest phase.");
    expect(t).toContain("Rewatch pair 2");
    expect(t).toContain("Recognition vs execution: not measured.");
    expect(t).toContain("No earlier reviewed solves to compare with yet.");
    expect(html).not.toContain("vs your average");
    expect(html).not.toContain('data-testid="phase-split"');
  });

  it("missing PLL timestamp: PLL shown as unavailable, stub at the end, slowest not named", () => {
    const { end: _e, ...m } = FULL;
    const html = render(review("r", m));
    const t = text(html);
    expect(t).toContain("Total unknown");
    expect(t).toContain("Not available: needs Solve complete");
    expect(html).toContain('data-testid="phase-stub-end"');
    expect(html).toContain('data-testid="slowest-pending"');
    expect(t).toContain("Mark Solve complete to settle it.");
    expect(html).not.toContain('data-testid="slowest-advice"');
  });

  it("missing OLL mark: OLL+PLL drawn as one hatched stretch", () => {
    const { oll: _o, ...m } = FULL;
    const html = render(review("r", m));
    expect(html).toContain('data-phases="oll,pll"');
    expect(html).toContain("phase-merged");
    expect(text(html)).toContain("Split not marked");
  });

  it("no marks: empty state, no bar, no advice", () => {
    const html = render(review("r", {}));
    expect(html).toContain('data-testid="summary-empty"');
    expect(html).not.toContain('data-testid="phase-bar"');
    expect(html).not.toContain("slowest-");
  });

  it("with earlier solves: per-phase comparison column", () => {
    const now = review("now", FULL, { createdAt: 5000 });
    const old = review("old", { start: 0, cross: 3, f2l: 12, oll: 14, end: 17 }, { createdAt: 1 });
    const t = text(render(now, [now, old]));
    expect(t).toContain("vs your average");
    expect(t).toContain("−1.00 s vs 3.00 s"); // cross 2.0 vs 3.0
    expect(t).toContain("−0.50 s vs 3.00 s"); // pll 2.5 vs 3.0
    expect(t).not.toContain("No earlier reviewed solves");
  });

  it("renders a recognition/execution split only when one is supplied", () => {
    const html = render(review("r", FULL), undefined, { splits: { pll: { recognitionSec: 0.8, executionSec: 1.7 } } });
    expect(html).toContain('data-testid="phase-split"');
    expect(text(html)).toContain("recognition 0.80 s · execution 1.70 s");
    expect(text(html)).toContain("not measured"); // other phases
    expect(html).not.toContain('data-testid="summary-no-split"');
  });

  it("out-of-order marks: warning, nothing drawn", () => {
    const html = render(review("r", { start: 5, cross: 3, f2l: 8, oll: 9, end: 10 }));
    expect(text(html)).toContain("Marks are out of order");
    expect(html).not.toContain('data-testid="phase-bar"');
  });
});

describe("SolveSummaryCard with invalid marks", () => {
  const negative = /−\d|-\d/; // a minus sign before a digit (times, shares, deltas)

  it("1. NaN or Infinity marks: nothing numeric is printed for the phases, no slowest claim", () => {
    for (const markers of [{ start: 0, cross: NaN, f2l: 10, oll: 11, end: 12 }, { start: 0, cross: 2, f2l: 10, oll: 11, end: Infinity }]) {
      const html = render(review("r", markers));
      const t = text(html);
      expect(t).not.toMatch(/NaN|Infinity/);
      expect(t).toContain("Some marks aren't valid times");
      expect(t).toContain("Total unavailable");
      expect(html.match(/Invalid marks/g)).toHaveLength(4);
      expect(t).not.toContain("Slowest phase");
      expect(t).not.toContain("longest phase");
      expect(html).not.toContain('data-testid="phase-bar"');
    }
  });

  it("2. out-of-order marks: no negative times or shares in the table", () => {
    const html = render(review("r", { start: 5, cross: 3, f2l: 8, oll: 9, end: 10 }));
    const t = text(html);
    expect(t).toContain("Marks are out of order");
    expect(t).not.toMatch(negative);
    expect(html.match(/Invalid marks/g)).toHaveLength(4);
  });

  it("3. bad pair marks: no ticks, a note, no negative pair time", () => {
    const html = render(review("r", { start: 0, cross: 2, pair1: 9, pair2: 3, pair3: 9.5, f2l: 10, oll: 11, end: 12 }));
    const t = text(html);
    expect(html).not.toContain('class="pair-tick"');
    expect(html).toContain('data-testid="summary-pair-issues"');
    expect(t).not.toMatch(negative);
    expect(t).not.toContain("Slowest marked pair");
  });

  it("5a. all-zero marks: says no phase took time, doesn't blame an unknown phase", () => {
    const html = render(review("r", { start: 0, cross: 0, f2l: 0, oll: 0, end: 0 }));
    const t = text(html);
    expect(html).toContain('data-testid="slowest-none"');
    expect(t).not.toContain("could be the slowest");
    expect(html).not.toContain('data-testid="phase-bar"');
  });

  it("5c. tie: names the joint slowest phases", () => {
    const html = render(review("r", { start: 0, cross: 3, f2l: 6, oll: 7, end: 8 }));
    const t = text(html);
    expect(t).toContain("Joint slowest: Cross and F2L");
    expect(html.match(/Joint slowest<\/span>/g)).toHaveLength(2); // row badges
    expect(html).toContain('class="phase-block phase-cross is-slowest"');
    expect(html).toContain('class="phase-block phase-f2l is-slowest"');
  });
});
