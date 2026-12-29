/**
 * The scan and check flows as a person meets them: doubtful input is shown
 * for a decision (never decided for them), a proposed fix changes nothing
 * until confirmed, and the video file checks run before anything is read.
 */
import { expect, test, type Page } from "@playwright/test";
import { join } from "node:path";
import { LABELLED_SOLVES } from "../unit/fixtures/labelled-solves";

const MOTION = join(process.cwd(), "tests/e2e/.artifacts/motion-solve.webm");
const TIER_B = join(process.cwd(), "tests/scan/tier-b");
const SOLVE = LABELLED_SOLVES[0]!;
const SCRAMBLE_1 = "U B R2 D2 R2 D2 F' D2 B' F2 L' B' L' D2 R2 F' D'";

async function openReview(page: Page) {
  await page.goto("/");
  await page.getByTestId("new-video-input").setInputFiles(MOTION);
  await expect(page.getByTestId("review-video")).toBeVisible();
}

test.describe("scan and check flows", () => {
  test.skip(({ isMobile }) => isMobile, "desktop only");

  test("a typed look-alike is shown for a decision, by move number, and saved only once decided", async ({ page }) => {
    await openReview(page);
    const card = page.getByTestId("scramble-card");
    await page.getByTestId("scramble-input").fill("R1 U F2 D");
    await page.getByTestId("scramble-save").click();
    await expect(card.getByRole("alert")).toContainText("Move 1:");
    await expect(card.getByRole("alert")).toContainText("misread ' (prime)");
    const review = card.getByTestId("scan-review");
    await expect(review).toBeVisible();
    await expect(review).toContainText("Typed — no scan confidence");
    const first = review.getByTestId("scan-token").first();
    await expect(first).toHaveAttribute("data-status", "unsure");
    // No confidence for typed input: an explicit marker, never a number.
    await expect(first).toHaveAttribute("data-score", "none");
    await expect(first).toHaveAttribute("aria-label", /typed, no scan confidence/);
    // Nothing is saved, and "Use" waits for the decision.
    await expect(card.getByTestId("scramble-text")).toHaveCount(0);
    await expect(review.getByTestId("scan-use")).toBeDisabled();
    await expect(review.getByTestId("scan-pending")).toContainText("1 move needs your decision");
    await first.click();
    await review.getByTestId("scan-option").filter({ hasText: "Use R'" }).click();
    await expect(review.getByTestId("scan-use")).toBeEnabled();
    await review.getByTestId("scan-use").click();
    await expect(card.getByTestId("scramble-text")).toHaveText("R' U F2 D");
  });

  test("a scanned scramble image shows a match score per move and changes nothing on cancel", async ({ page }) => {
    await openReview(page);
    const card = page.getByTestId("scramble-card");
    await card.getByTestId("scramble-scan-input").setInputFiles(join(TIER_B, "B-scr-2-clean.png"));
    const review = card.getByTestId("scan-review");
    await expect(review).toBeVisible({ timeout: 30_000 });
    await expect(review).toContainText("Scanned on this device");
    const scores = await review.getByTestId("scan-token").evaluateAll((els) => els.map((e) => e.getAttribute("data-score") ?? ""));
    expect(scores.length).toBeGreaterThan(10);
    for (const s of scores) expect(Number(s)).toBeGreaterThan(0);
    await review.getByTestId("scan-cancel").click();
    await expect(review).toHaveCount(0);
    await expect(card.getByTestId("scramble-text")).toHaveCount(0);
  });

  test("a blank image is reported as nothing read, and can't be used", async ({ page }) => {
    await openReview(page);
    const card = page.getByTestId("scramble-card");
    await card.getByTestId("scramble-scan-input").setInputFiles(join(TIER_B, "B-empty-blank.png"));
    const review = card.getByTestId("scan-review");
    await expect(review).toBeVisible({ timeout: 30_000 });
    await expect(review.getByTestId("scan-problems")).toContainText("No text was found");
    await expect(review.getByTestId("scan-use")).toBeDisabled();
  });

  test("a wrong turn: the fix is shown before → after, applied only when confirmed, and the steps are worked out again", async ({ page }) => {
    await openReview(page);
    await page.getByTestId("scramble-input").fill(SCRAMBLE_1);
    await page.getByTestId("scramble-save").click();
    await expect(page.getByTestId("scramble-text")).toHaveText(SCRAMBLE_1);

    const card = page.getByTestId("solution-card");
    const typo = SOLVE.text.replace("U R U' R' // pair1", "U R U R' // pair1");
    await page.getByTestId("solution-input").fill(typo);
    await page.getByTestId("solution-save").click();
    const repairs = card.getByTestId("solution-repairs");
    await expect(repairs).toContainText("move 9: U → U'");
    await expect(card.getByTestId("solution-flags")).toContainText("Move 9 (U):");

    await repairs.getByTestId("proposal-review").first().click();
    const confirm = card.getByTestId("confirm-change");
    await expect(confirm).toContainText("Before:");
    await expect(confirm).toContainText("After:");
    // Not applied yet: the saved moves still have the typo.
    await page.getByTestId("solution-edit").click();
    await expect(page.getByTestId("solution-input")).toHaveValue(typo);
    await page.getByTestId("solution-save").click();

    await card.getByTestId("solution-repairs").getByTestId("proposal-review").first().click();
    await card.getByTestId("confirm-apply").click();
    await expect(card).toContainText("Steps and times were worked out again");
    await expect(card.getByTestId("solution-repairs")).toHaveCount(0);
    await expect(card).not.toContainText("isn't solved");
    await expect(card.getByTestId("solution-steps")).toContainText("PLL");
  });

  test("a file that isn't a video is refused before anything is read (regression)", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("new-video-input").setInputFiles(join(TIER_B, "B-scr-2-clean.png"));
    await expect(page.getByRole("alert").filter({ hasText: "Video not opened" })).toContainText("doesn't look like a video file");
    await expect(page.getByTestId("review-video")).toHaveCount(0);
  });

  test("a video over the cap is refused with its size and what to do (MOCKED size: the File's size is overridden, no large file is made)", async ({ page }) => {
    await page.goto("/");
    const created = await page.evaluate(() => {
      const made: string[] = [];
      const orig = URL.createObjectURL.bind(URL);
      URL.createObjectURL = (o: Blob | MediaSource) => {
        made.push("url");
        return orig(o);
      };
      (window as unknown as { __made: string[] }).__made = made;
      const input = document.querySelector('[data-testid="new-video-input"]') as HTMLInputElement;
      const file = new File([new Uint8Array(16)], "long-session.mp4", { type: "video/mp4" });
      Object.defineProperty(file, "size", { value: 250 * 1024 * 1024 + 1 });
      Object.defineProperty(input, "files", { value: [file], configurable: true });
      input.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    });
    expect(created).toBe(true);
    const alert = page.getByRole("alert").filter({ hasText: "Video not opened" });
    await expect(alert).toContainText('"long-session.mp4" is 250.0 MiB (262,144,001 bytes), over the 250 MiB limit');
    await expect(alert).toContainText("Trim the clip");
    await expect(page.getByTestId("review-video")).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { __made: string[] }).__made.length)).toBe(0);
  });
});
