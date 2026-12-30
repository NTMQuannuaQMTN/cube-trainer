/**
 * Tier B: labelled synthetic images (frozen in tests/scan/tier-b/) through
 * the real scanning path in the browser: the image file is chosen in the
 * Scramble or Solution card, decoded, read by the on-device scanner, read
 * as moves and checked, and the per-move chips are read back from the page.
 * Nothing is decided on the person's behalf: the scores are of the reading
 * as first shown. The report goes to tests/scan/.reports/tier-b.txt.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fromAlg } from "../../src/cube/facelets";
import { report, scoreFixture, type FixtureScore, type ReadResult } from "../scan/metrics";
import { LABELLED_SOLVES, startState } from "../unit/fixtures/labelled-solves";

const DIR = join(process.cwd(), "tests/scan/tier-b");
const REPORTS = join(process.cwd(), "tests/scan/.reports");
const MOTION = join(process.cwd(), "tests/e2e/.artifacts/motion-solve.webm");

interface Entry {
  id: string;
  file: string;
  kind: "scramble" | "moves";
  category: string;
  note: string;
  truth: string[];
  times?: number[];
  solve?: number;
  font: string;
  templateFont: boolean;
  variant: string;
  mustFlag: boolean;
}
const raw = JSON.parse(readFileSync(join(DIR, "manifest.json"), "utf8")) as { fixtures: Omit<Entry, "mustFlag">[]; templateFonts: string[] };
/** Images of wrong, illegal or empty input must be flagged; clean ones need not (derived from the frozen category). */
const manifest = { ...raw, fixtures: raw.fixtures.map((f): Entry => ({ ...f, mustFlag: f.category !== "clean" })) };

/**
 * Scrambles giving each labelled solve's start state, so the Solution card
 * can check scanned moves against the cube. Solve 1's is the labelled one;
 * the others were found with min2phase from the labelled start states, and
 * are checked against them below (a derivation, not a new label).
 */
const SOLVE_SCRAMBLES = [
  "U B R2 D2 R2 D2 F' D2 B' F2 L' B' L' D2 R2 F' D'",
  "F' D' B D' B2 F2 R2 U2 R2 D F2 R2 U2 R2 L B U2 F R' B2 U",
  "L' F2 L B R2 D R' D R B' R2 F' R2 B2 L2 B D2 B' U2 R2 L2",
  "L2 U' B2 F2 L2 F2 R U2 B2 U2 B2 F2 R2 U R' F' U2 B2 R2 B2",
  "D R B U2 D2 R' D' B' U F2 D2 F2 L U2 R D2 F2 R U2 D2 L",
  "L D R' U2 R2 B' R' U R2 B R2 B' D2 B U2 R2 B U2 B D2 U",
];

/**
 * Tuning split, fixed before any threshold was tuned: thresholds were only
 * looked at and adjusted on "tune" images; "held-out" images are reported
 * apart as the fairer estimate. Scrambles S2, S4, S6, S8 and solves 1, 3, 5
 * (plus the wrong-turn and empty images) are for tuning; S1, S3, S5, S7 and
 * solves 2, 4, 6 (plus the Rw' image) are held out.
 */
export function splitOf(f: Entry): "tune" | "held-out" {
  if (f.kind === "scramble") {
    const n = /^B-scr-(\d+)-/.exec(f.id);
    return n && Number(n[1]) % 2 === 1 ? "held-out" : "tune";
  }
  return f.solve !== undefined && f.solve % 2 === 1 ? "held-out" : "tune";
}

async function readChips(review: Locator): Promise<{ result: ReadResult; raw: string[] }> {
  const chips = await review.getByTestId("scan-token").evaluateAll((els) =>
    els.map((e) => ({
      move: e.getAttribute("data-move") || null,
      t: e.getAttribute("data-t") ? Number(e.getAttribute("data-t")) : null,
      flagged: e.getAttribute("data-flagged") === "true",
      raw: e.querySelector(".scan-raw")?.textContent ?? "",
      status: e.getAttribute("data-status") ?? "",
      score: e.getAttribute("data-score") ?? "",
    })),
  );
  const problems = Number(await review.getByTestId("scan-problems").getAttribute("data-count"));
  return {
    result: { moves: chips.map((c) => c.move), times: chips.map((c) => c.t), flagged: chips.flatMap((c, i) => (c.flagged ? [i] : [])), problems },
    raw: chips.map((c) => `${c.raw}${c.flagged ? `{${c.status}${c.move && c.move !== c.raw ? `→${c.move}` : ""}}` : ""}[${c.score}]`),
  };
}

async function setScramble(page: Page, scramble: string) {
  const card = page.getByTestId("scramble-card");
  if (await page.getByTestId("scramble-edit").isVisible()) await page.getByTestId("scramble-edit").click();
  await page.getByTestId("scramble-input").fill(scramble);
  await page.getByTestId("scramble-save").click();
  await expect(card.getByTestId("scramble-text")).toHaveText(scramble);
}

test.describe("tier B: labelled synthetic images through the scanner", () => {
  test.skip(({ isMobile }) => isMobile, "run once, on desktop");

  test("scan every frozen image and score the readings", async ({ page }) => {
    test.setTimeout(600_000);
    SOLVE_SCRAMBLES.forEach((s, i) => expect(fromAlg(s).join(), `scramble for solve ${i + 1}`).toBe(startState(LABELLED_SOLVES[i]!.text).join()));
    const outside: string[] = [];
    // Uploads count too, even to this machine: scanned images must never be sent anywhere.
    const uploads: string[] = [];
    page.on("request", (r) => {
      const u = r.url();
      if (!u.startsWith(`http://127.0.0.1:${process.env.E2E_PORT ?? "4917"}`) && !u.startsWith("blob:") && !u.startsWith("data:")) outside.push(u);
      if (r.method() !== "GET" || (r.postDataBuffer()?.length ?? 0) > 0) uploads.push(`${r.method()} ${u}`);
    });
    await page.goto("/");
    await page.getByTestId("new-video-input").setInputFiles(MOTION);
    await expect(page.getByTestId("review-video")).toBeVisible();

    const scores: (FixtureScore & { font: string; templateFont: boolean; variant: string; split: string; raw: string[] })[] = [];
    const scrambles = manifest.fixtures.filter((f) => f.kind === "scramble");
    const moves = manifest.fixtures.filter((f) => f.kind === "moves").sort((a, b) => (a.solve ?? -1) - (b.solve ?? -1));

    const scrambleCard = page.getByTestId("scramble-card");
    for (const f of scrambles) {
      await scrambleCard.getByTestId("scramble-scan-input").setInputFiles(join(DIR, f.file));
      const review = scrambleCard.getByTestId("scan-review");
      await expect(review, f.id).toBeVisible({ timeout: 30_000 });
      const { result, raw } = await readChips(review);
      scores.push({ ...scoreFixture(f, result, null), font: f.font, templateFont: f.templateFont, variant: f.variant, split: splitOf(f), raw });
      await review.getByTestId("scan-cancel").click();
      await expect(review).toHaveCount(0);
    }

    const solutionCard = page.getByTestId("solution-card");
    let current: number | null = null;
    for (const f of moves) {
      const solve = f.solve ?? null;
      if (solve !== null && solve !== current) {
        await setScramble(page, SOLVE_SCRAMBLES[solve]!);
        current = solve;
      }
      await solutionCard.getByTestId("solution-scan-input").setInputFiles(join(DIR, f.file));
      const review = solutionCard.getByTestId("scan-review");
      await expect(review, f.id).toBeVisible({ timeout: 30_000 });
      const { result, raw } = await readChips(review);
      const start = solve !== null ? startState(LABELLED_SOLVES[solve]!.text) : null;
      scores.push({ ...scoreFixture(f, result, start), font: f.font, templateFont: f.templateFont, variant: f.variant, split: splitOf(f), raw });
      await review.getByTestId("scan-cancel").click();
      await expect(review).toHaveCount(0);
    }

    const byFont = (seen: boolean) => scores.filter((s) => s.templateFont === seen && s.category !== "empty");
    const text = [
      report("Tier B — labelled synthetic images, all (frozen fixtures)", scores),
      report("Tier B — held-out half (not looked at while tuning)", scores.filter((s) => s.split === "held-out")),
      report("Tier B — tuning half (thresholds were adjusted on these)", scores.filter((s) => s.split === "tune")),
      report(`Tier B — images in a template font (${manifest.templateFonts.join(", ")})`, byFont(true)),
      report("Tier B — images in a held-out font (not used to build letter shapes)", byFont(false)),
      ...[...new Set(scores.map((s) => s.variant))].map((v) => {
        const vs = scores.filter((s) => s.variant === v);
        const exact = vs.filter((s) => s.exact).length;
        const n = vs.reduce((a, s) => a + s.n, 0);
        const c = vs.reduce((a, s) => a + s.correct, 0);
        return `variant ${v}: ${vs.length} images, exact ${exact}, per-move ${c}/${n}, flagged ${vs.reduce((a, s) => a + s.flaggedCount, 0)}, silent wrong ${vs.reduce((a, s) => a + s.silentWrong, 0)}`;
      }),
    ].join("\n\n");
    mkdirSync(REPORTS, { recursive: true });
    writeFileSync(join(REPORTS, "tier-b.txt"), `${text}\n`);
    writeFileSync(join(REPORTS, "tier-b.json"), JSON.stringify(scores, null, 1));
    console.log(text);

    expect(outside, "requests outside this machine").toEqual([]);
    expect(uploads, "non-GET requests or requests with a body").toEqual([]);
    expect(scores.filter((s) => s.silentWrong > 0).map((s) => `${s.id}: ${s.detail}`), "silent wrong moves").toEqual([]);
    expect(scores.filter((s) => s.silentSeq).map((s) => s.id), "silent wrong sequences").toEqual([]);
    expect(scores.filter((s) => s.timeSilent > 0).map((s) => `${s.id}: ${s.detail}`), "silent wrong times").toEqual([]);
    expect(scores.filter((s) => s.mustFlagMissed).map((s) => s.id), "must-flag fixtures with no flag").toEqual([]);
  });
});
