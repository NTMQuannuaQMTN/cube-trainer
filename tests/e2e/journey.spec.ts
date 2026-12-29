import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { MOTION_PLAN } from "./make-fixture-video";
import { LABELLED_SOLVES, readLabels } from "../unit/fixtures/labelled-solves";
import { join } from "node:path";

const ARTIFACTS = join(process.cwd(), "tests/e2e/.artifacts");
const VIDEO = join(ARTIFACTS, "synthetic-solve.webm");
const RENAMED = join(ARTIFACTS, "renamed-copy.webm");
const PORTRAIT = join(ARTIFACTS, "portrait-solve.webm");
const MOTION = join(ARTIFACTS, "motion-solve.webm");
const SHOTS = process.env.SCREENSHOT_DIR ?? join(ARTIFACTS, "screenshots");
mkdirSync(SHOTS, { recursive: true });

const ORIGIN = `http://127.0.0.1:${process.env.E2E_PORT ?? "4917"}`;

/** Record every request the page makes, to prove nothing leaves the machine. */
function watchNetwork(page: Page) {
  const requests: { url: string; method: string; postBytes: number }[] = [];
  page.on("request", (r) => requests.push({ url: r.url(), method: r.method(), postBytes: r.postDataBuffer()?.length ?? 0 }));
  return {
    requests,
    assertLocalOnly() {
      const external = requests.filter((r) => !r.url.startsWith(ORIGIN) && !r.url.startsWith("blob:") && !r.url.startsWith("data:"));
      expect(external, `external requests: ${JSON.stringify(external)}`).toEqual([]);
      const uploads = requests.filter((r) => r.method !== "GET" || r.postBytes > 0);
      expect(uploads, `non-GET requests: ${JSON.stringify(uploads)}`).toEqual([]);
    },
  };
}

async function shot(page: Page, name: string) {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(250); // let the 0.2 s view fade-in finish
  await page.screenshot({ animations: "disabled", path: join(SHOTS, `${test.info().project.name}-${name}.png`), fullPage: true });
}

async function seekTo(page: Page, t: number) {
  await page.evaluate(
    (time) =>
      new Promise<void>((resolve) => {
        const v = document.querySelector("video")!;
        v.addEventListener("seeked", () => resolve(), { once: true });
        v.currentTime = time;
      }),
    t,
  );
}

async function markNextAt(page: Page, t: number, expectLabel: string) {
  await seekTo(page, t);
  const btn = page.getByTestId("mark-next");
  await expect(btn).toContainText(expectLabel);
  await btn.click();
  await expect(page.getByRole("status").filter({ hasText: `${expectLabel} marked at` })).toBeVisible();
}

const row = (page: Page, label: string) =>
  page.getByTestId("breakdown").locator("tr").filter({ has: page.getByRole("rowheader", { name: label, exact: true }) });

const phase = (page: Page) => page.getByTestId("timer-pad");

test.describe("desktop journey", () => {
  test.skip(({ isMobile }) => isMobile, "desktop only");

  test("review → next step → drill → results → reload persistence", async ({ page }) => {
    const net = watchNetwork(page);
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Review a solve" })).toBeVisible();
    await shot(page, "01-review-empty");

    // 1. Open a local video.
    await page.getByTestId("new-video-input").setInputFiles(VIDEO);
    await expect(page.getByTestId("review-video")).toBeVisible();
    // The synthetic clip is recorded for 9 s; the encoded length varies slightly by machine.
    await expect(page.getByTestId("current-time")).toContainText(/\/ 0:(08|09)\./);

    // Playback controls: play, speed, pause.
    await page.getByRole("button", { name: "Play video" }).click();
    await page.getByLabel("Speed").selectOption("0.5");
    await page.waitForTimeout(400);
    await page.getByRole("button", { name: "Pause video" }).click();
    expect(await page.evaluate(() => document.querySelector("video")!.playbackRate)).toBe(0.5);
    await page.getByRole("button", { name: "Forward 1 second" }).click();

    // 2. Mark boundaries (pair 1 marked; pairs 2–3 left unknown on purpose).
    await markNextAt(page, 0.5, "Solve start");
    await markNextAt(page, 1.6, "Cross complete");
    await markNextAt(page, 2.2, "F2L pair 1 complete");
    await page.getByLabel(/Include individual F2L pairs/).uncheck();
    await markNextAt(page, 4.4, "F2L pair 4 complete (F2L complete)");
    await markNextAt(page, 5.8, "OLL complete");
    await markNextAt(page, 7.6, "Solve complete");

    // Invalid ordering is rejected.
    await page.getByRole("button", { name: "Edit time for Cross complete" }).click();
    await page.getByLabel("Time for Cross complete").fill("0:00.20");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("alert").filter({ hasText: "must come after Solve start" })).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    // Timestamps past the end of the video are rejected.
    await page.getByRole("button", { name: "Edit time for Solve complete" }).click();
    await page.getByLabel("Time for Solve complete").fill("9.5");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("alert").filter({ hasText: "past the end of the video" })).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    // Remove and re-enter a marker by typing.
    await page.getByRole("button", { name: "Remove F2L pair 1 complete" }).click();
    await expect(page.locator('[data-boundary="pair1"]')).toContainText("Not marked");
    await page.getByRole("button", { name: "Edit time for F2L pair 1 complete" }).click();
    await page.getByLabel("Time for F2L pair 1 complete").fill("2.2");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator('[data-boundary="pair1"]')).toContainText("0:02.20");

    // 3. Breakdown: measured where marked, unknown where not.
    await expect(row(page, "Cross")).toContainText("1.10 s");
    await expect(row(page, "F2L (total)")).toContainText("2.80 s");
    await expect(row(page, "Pair 1")).toContainText("0.60 s");
    await expect(row(page, "Pair 2")).toContainText("unknown");
    await expect(row(page, "Pair 3")).toContainText("unknown");
    await expect(row(page, "Pair 4")).toContainText("unknown");
    await expect(row(page, "Total solve")).toContainText("7.10 s");
    await expect(page.getByText("Estimates from your marks")).toBeVisible();

    // Solve at a glance: phase bar, slowest phase with advice, honest notes.
    const glance = page.getByTestId("solve-summary");
    await expect(glance.getByTestId("summary-total")).toContainText("7.10 s");
    await expect(glance.locator(".phase-block[data-phases]")).toHaveCount(4);
    await expect(glance.locator(".pair-tick")).toHaveCount(1);
    const advice = page.getByTestId("slowest-advice");
    await expect(advice).toHaveAttribute("data-phase", "f2l");
    await expect(advice).toContainText("F2L took 2.80 s, 39% of the 7.10 s solve, the longest phase.");
    await expect(advice).toContainText("Only pair 1 has both its marks (0.60 s); 3 pair times unknown, so the slowest pair can't be named.");
    await expect(page.getByTestId("summary-no-history")).toBeVisible();
    await expect(page.getByTestId("summary-no-split")).toContainText("Recognition vs execution: not measured");
    // The advice plays the F2L section (cross 1.6 → F2L 4.4) and stops at its end.
    await advice.getByRole("button", { name: "Rewatch F2L" }).click();
    await expect.poll(() => page.evaluate(() => { const v = document.querySelector("video")!; return v.paused && Math.abs(v.currentTime - 4.4) < 0.1; }), { timeout: 15_000 }).toBe(true);
    await glance.screenshot({ path: join(SHOTS, "desktop-15-solve-summary-full.png") });

    // OLL and PLL cases chosen manually (grouped selectors).
    await page.getByLabel("PLL case").selectOption("PLL-Jb");
    await page.getByLabel("OLL case").selectOption("OLL-27");
    await expect(row(page, "PLL case")).toContainText("Jb perm");
    await expect(row(page, "OLL case")).toContainText("OLL 27");
    await seekTo(page, 1.0);
    await shot(page, "02-review-annotated");

    // 4. Confirm → one prioritised next step.
    await page.getByTestId("confirm-review").click();
    await expect(page.getByRole("heading", { name: "Suggested next step", level: 1 })).toBeVisible();
    const primary = page.getByTestId("primary-rec");
    await expect(primary).toHaveAttribute("data-rule", "practise-solve-case");
    await expect(primary).toContainText("Practise Jb perm");
    await expect(primary).toContainText("Tentative");
    await expect(primary).toContainText("PLL marked as Jb perm; PLL stage 1.80 s (manually marked)");
    await expect(primary).toContainText("Sample: 1 reviewed solve");
    await expect(page.getByText("Rule-based coaching")).toBeVisible();
    await shot(page, "03-next-step");

    // 5. Recommendation opens straight into training on that case.
    await page.getByTestId("primary-action").click();
    await expect(page).toHaveURL(/#\/train\?set=PLL&cases=PLL-Jb&from=practise-solve-case&go=1/);
    await expect(page.getByTestId("training-summary")).toContainText("1 case: Jb");
    await expect(page.getByText("Opened from your suggested next step")).toBeVisible();
    // The setup comes from the solver: face turns only, and not the algorithm reversed.
    const setup = page.getByTestId("setup-moves");
    await expect(setup).not.toContainText("Generating", { timeout: 15_000 });
    const setupText = (await setup.textContent())!.trim();
    expect(setupText).toMatch(/^([URFDLB]['2]? ?)+$/);
    expect(setupText).not.toContain("R U R' F' R U R' U' R' F R2 U' R'"); // Jb itself
    expect(setupText).not.toContain("R U2 R2 F' R U R U' R' F R U' R'"); // Jb reversed (with AUFs stripped)
    // Case name and algorithm stay hidden until asked for.
    await expect(page.getByTestId("algorithm")).toBeHidden();
    await expect(page.getByTestId("current-case")).toBeHidden();
    await shot(page, "04-trainer-ready");

    // Space on a focused button keeps native behaviour and does not start the timer.
    await page.getByTestId("toggle-hint").focus();
    await page.keyboard.press("Space");
    await expect(page.getByTestId("algorithm")).toBeVisible();
    await expect(page.getByTestId("current-case")).toContainText("Jb perm");
    await expect(page.getByTestId("algorithm")).toHaveText("R U R' F' R U R' U' R' F R2 U' R'");
    await expect(phase(page)).toHaveAttribute("data-phase", "idle");
    await shot(page, "04b-trainer-hint");
    await page.getByTestId("toggle-hint").click(); // mouse click moves focus to the timer
    await expect(page.getByTestId("algorithm")).toBeHidden();

    // 6a. A successful timed attempt: hold → ready → release → stop.
    const scrollBefore = await page.evaluate(() => window.scrollY);
    await page.keyboard.down("Space");
    await expect(phase(page)).toHaveAttribute("data-phase", "holding");
    await expect(phase(page)).toHaveAttribute("data-phase", "ready", { timeout: 2000 });
    await page.keyboard.down("Space"); // auto-repeat while held: ignored
    await page.keyboard.up("Space");
    await expect(phase(page)).toHaveAttribute("data-phase", "running");
    await page.waitForTimeout(700);
    await page.keyboard.down("Space");
    await expect(phase(page)).toHaveAttribute("data-phase", "stopped");
    await page.keyboard.down("Space"); // repeat while stopping: still stopped
    await page.keyboard.up("Space"); // stop-key release must not start a new attempt
    await page.waitForTimeout(300);
    await expect(phase(page)).toHaveAttribute("data-phase", "stopped");
    expect(await page.evaluate(() => window.scrollY)).toBe(scrollBefore);
    const shown = Number(await page.getByTestId("timer-digits").textContent());
    expect(shown).toBeGreaterThan(0.6);
    expect(shown).toBeLessThan(2.5);
    await shot(page, "05-trainer-stopped");
    await page.keyboard.press("1"); // Successful
    await expect(phase(page)).toHaveAttribute("data-phase", "idle");
    await expect(page.getByTestId("attempt-list").locator("li")).toHaveCount(1);
    await expect(page.getByTestId("attempt-list")).toContainText("Successful");
    await expect(page.getByTestId("attempt-list")).toContainText("TPS");
    await expect(page.getByRole("status").filter({ hasText: /Saved: Jb perm .* TPS/ })).toBeVisible();

    // 6b. Releasing too early does not start.
    await page.keyboard.down("Space");
    await page.waitForTimeout(80);
    await page.keyboard.up("Space");
    await expect(phase(page)).toHaveAttribute("data-phase", "idle");

    // 6c. A mistaken attempt via the button.
    await page.keyboard.down("Space");
    await expect(phase(page)).toHaveAttribute("data-phase", "ready", { timeout: 2000 });
    await page.keyboard.up("Space");
    await page.waitForTimeout(500);
    await page.keyboard.press("Space");
    await expect(phase(page)).toHaveAttribute("data-phase", "stopped");
    await page.getByTestId("verdict-mistake").click();
    await expect(page.getByTestId("attempt-list").locator("li")).toHaveCount(2);

    // 6d. Interruption while running is not saved.
    await page.getByTestId("timer-pad").focus();
    await page.keyboard.down("Space");
    await expect(phase(page)).toHaveAttribute("data-phase", "ready", { timeout: 2000 });
    await page.keyboard.up("Space");
    await expect(phase(page)).toHaveAttribute("data-phase", "running");
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    await expect(phase(page)).toHaveAttribute("data-phase", "interrupted");
    await expect(page.getByText("Attempt interrupted — not saved")).toBeVisible();
    await shot(page, "06-trainer-interrupted");
    await page.getByRole("button", { name: "Dismiss" }).click();
    await expect(page.getByTestId("attempt-list").locator("li")).toHaveCount(2);

    // 6e. Discard control.
    await page.keyboard.down("Space");
    await expect(phase(page)).toHaveAttribute("data-phase", "ready", { timeout: 2000 });
    await page.keyboard.up("Space");
    await page.waitForTimeout(200);
    await page.keyboard.press("Space");
    await page.getByTestId("verdict-discard").click();
    await expect(page.getByText("Attempt discarded.")).toBeVisible();
    await expect(page.getByTestId("attempt-list").locator("li")).toHaveCount(2);

    const summary = page.getByTestId("session-summary");
    await expect(summary).toContainText("2 attempts");
    await expect(summary).toContainText("1 successful");
    await expect(summary).toContainText("1 mistake");
    await shot(page, "07-session-results");

    // 7. Back to next step after practice.
    await page.getByTestId("finish-session").click();
    await expect(page.getByTestId("primary-rec")).toBeVisible();

    // 8. Reload: records persist, video must be reselected.
    await page.reload();
    await page.getByRole("link", { name: /History/ }).click();
    await expect(page.getByTestId("session-history").locator("> li")).toHaveCount(1);
    await expect(page.getByTestId("session-history")).toContainText("2 attempts");
    await expect(page.getByTestId("history-stats")).toContainText("Jb perm");
    await shot(page, "08-history-after-reload");

    await page.getByRole("link", { name: /Review a solve/ }).click();
    await expect(page.getByText("Reselect the video to resume playback")).toBeVisible();
    await expect(page.locator('[data-boundary="start"]')).toContainText("0:00.50");
    await shot(page, "09-review-after-reload");
    // A renamed copy is not attached silently.
    await page.getByTestId("reattach-video-input").setInputFiles(RENAMED);
    await expect(page.getByText("This file looks similar but not identical.")).toBeVisible();
    await expect(page.getByText(/file name differs/)).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    // The original file matches and reattaches.
    await page.getByTestId("reattach-video-input").setInputFiles(VIDEO);
    await expect(page.getByTestId("review-video")).toBeVisible();
    await expect(row(page, "Total solve")).toContainText("7.10 s");


    // Storage never contains video data.
    const raw = await page.evaluate(() => localStorage.getItem("cubeTrainerPrototype:user")!);
    expect(raw).not.toMatch(/blob:|base64|data:video/);
    expect(raw.length).toBeLessThan(5000);

    net.assertLocalOnly();
  });

  test("skipped stages and unknown PLL keep the review useful", async ({ page }) => {
    const net = watchNetwork(page);
    await page.goto("/");
    await page.getByTestId("new-video-input").setInputFiles(VIDEO);
    await expect(page.getByTestId("review-video")).toBeVisible();
    await page.getByLabel(/Include individual F2L pairs/).uncheck();
    await markNextAt(page, 0.4, "Solve start");
    await markNextAt(page, 1.5, "Cross complete");
    await markNextAt(page, 4.0, "F2L pair 4 complete (F2L complete)");
    await page.getByLabel("OLL skip — OLL took no time").check();
    await expect(page.locator('[data-boundary="oll"]')).toContainText("Same as F2L complete (OLL skipped)");
    await markNextAt(page, 6.0, "Solve complete");
    await expect(row(page, "OLL")).toContainText("skipped");
    await expect(row(page, "PLL")).toContainText("2.00 s");
    await expect(row(page, "Total solve")).toContainText("5.60 s");
    await expect(page.getByTestId("summary-table").locator('tr[data-phase="oll"]')).toContainText("0.00 s skip");
    await expect(page.getByTestId("solve-summary").locator('.phase-block[data-phases="oll"]')).toHaveCount(0); // a skip draws nothing
    await expect(page.getByTestId("slowest-advice")).toHaveAttribute("data-phase", "f2l");
    await shot(page, "10-review-oll-skip");
    // Unknown PLL → the suggestion is to rewatch the PLL stage, linked to the video interval.
    await page.getByTestId("confirm-review").click();
    const primary = page.getByTestId("primary-rec");
    await expect(primary).toHaveAttribute("data-rule", "identify-pll");
    await page.getByTestId("primary-action").click();
    await expect(page).toHaveURL(/from=oll&to=end/);
    await expect(page.getByText(/Suggested section: OLL complete/)).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.querySelector("video")!.currentTime)).toBeCloseTo(4.0, 1);
    await shot(page, "11-review-interval");
    // PLL skip via the selector.
    await page.getByLabel("PLL case").selectOption("skip");
    await expect(page.locator('[data-boundary="end"]')).toContainText("Same as OLL complete (PLL skipped)");
    await expect(row(page, "Total solve")).toContainText("3.60 s");
    net.assertLocalOnly();
  });

  test("typed scramble and an uncropped portrait video", async ({ page }) => {
    const net = watchNetwork(page);
    await page.goto("/");
    await page.getByTestId("new-video-input").setInputFiles(PORTRAIT);
    const video = page.getByTestId("review-video");
    await expect(video).toBeVisible();
    const frame = page.locator(".video-frame");
    await expect(frame).toHaveAttribute("data-orientation", "portrait");
    // The whole clip shows: the frame has the clip's 9:16 shape, fits the window, and the video fills it exactly.
    // Both boxes measured in the same frame (the view fades in, so positions can move between calls).
    const [box, vbox] = await page.evaluate(() =>
      [".video-frame", "video"].map((sel) => {
        const r = document.querySelector(sel)!.getBoundingClientRect();
        return { width: r.width, height: r.height };
      }),
    );
    const viewport = page.viewportSize()!;
    expect(box!.height / box!.width).toBeCloseTo(640 / 360, 1);
    expect(box!.height).toBeLessThanOrEqual(viewport.height * 0.72 + 1);
    expect(vbox!.width).toBeCloseTo(box!.width, 0);
    expect(vbox!.height).toBeCloseTo(box!.height, 0);
    expect(await page.evaluate(() => { const v = document.querySelector("video")!; return [v.videoWidth, v.videoHeight]; })).toEqual([360, 640]);

    // Scramble: bad input is explained, good input is cleaned up and drawn.
    const input = page.getByTestId("scramble-input");
    await input.fill("R u F");
    await page.getByTestId("scramble-save").click();
    await expect(page.getByRole("alert").filter({ hasText: /"u" isn't a face turn/ })).toBeVisible();
    await expect(input).toHaveAttribute("aria-invalid", "true");
    await input.fill("D2 F2 U’ B2 R2 U F2 D' L2 U2   R' B' D' F' L' U F2 R' B U'");
    await input.press("Enter");
    const scramble = "D2 F2 U' B2 R2 U F2 D' L2 U2 R' B' D' F' L' U F2 R' B U'";
    await expect(page.getByTestId("scramble-text")).toHaveText(scramble);
    const card = page.getByTestId("scramble-card");
    await expect(card).toContainText("20 moves");
    const netSvg = page.getByTestId("scramble-net");
    await expect(netSvg.locator("rect")).toHaveCount(54);
    await expect(netSvg.locator('rect[data-face="U"]').nth(4)).toHaveAttribute("data-color", "white");
    await expect(netSvg.locator('rect[data-face="F"]').nth(4)).toHaveAttribute("data-color", "green");
    await expect(row(page, "Scramble")).toContainText(scramble);
    await seekTo(page, 1.5); // past the first frames, so the whole clip (red bars at its top and bottom edges) shows
    await shot(page, "27-review-portrait-scramble");

    // Saved with the review, shown in the list, and editable after a reload.
    await page.reload();
    await expect(page.getByTestId("scramble-text")).toHaveText(scramble);
    await page.getByText(/All reviews/).click();
    await expect(page.locator(".row-scramble")).toHaveText(scramble);
    await page.getByTestId("scramble-edit").click();
    await input.fill("R U R' U'");
    await page.getByTestId("scramble-save").click();
    await expect(page.getByTestId("scramble-text")).toHaveText("R U R' U'");
    await expect(card).toContainText(/shorter than an official scramble/);
    await card.getByRole("button", { name: "Remove" }).click();
    await expect(input).toHaveValue("");
    await expect(row(page, "Scramble")).toContainText("not entered");
    await shot(page, "28-review-scramble-entry");
    net.assertLocalOnly();
  });

  test("motion suggestions fill marks for the user to check", async ({ page }) => {
    const net = watchNetwork(page);
    await page.goto("/");
    await page.getByTestId("new-video-input").setInputFiles(MOTION);
    await expect(page.getByTestId("review-video")).toBeVisible();
    await page.getByTestId("suggest-scan").click();
    await expect(page.getByRole("status").filter({ hasText: /Watching the video for movement/ })).toBeVisible();
    const list = page.getByTestId("suggest-list");
    await expect(list).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("motion-strip")).toBeVisible();

    // The clip's recording starts a moment before its drawing does, so compare gaps between
    // suggestions with the gaps in the clip's plan rather than absolute times.
    const ids = ["start", "cross", "pair1", "pair2", "pair3", "f2l", "oll", "end"];
    const times = await Promise.all(ids.map(async (id) => Number(await list.locator(`li[data-boundary="${id}"]`).getAttribute("data-time"))));
    const planned = [MOTION_PLAN.start, ...MOTION_PLAN.pauses.map(([a]) => a), MOTION_PLAN.end];
    for (let i = 1; i < ids.length; i++) {
      expect(times[i]! - times[i - 1]!, `${ids[i - 1]} → ${ids[i]}`).toBeCloseTo(planned[i]! - planned[i - 1]!, 0);
      expect(Math.abs(times[i]! - times[i - 1]! - (planned[i]! - planned[i - 1]!)), `${ids[i - 1]} → ${ids[i]}`).toBeLessThan(0.35);
    }
    const offset = times[0]! - planned[0]!;
    expect(offset).toBeGreaterThan(-0.2);
    expect(offset).toBeLessThan(1.5);

    // Mark the start by hand first: filling never overwrites it.
    await seekTo(page, times[0]! + 0.1);
    await page.getByTestId("mark-next").click();
    await page.getByTestId("suggest-fill").click();
    await expect(page.getByRole("status").filter({ hasText: "7 marks filled in" })).toBeVisible();
    await expect(page.locator('.marker-row[data-suggested="true"]')).toHaveCount(7);
    await expect(page.locator('[data-boundary="start"]').first()).not.toHaveAttribute("data-suggested", "true");
    await expect(page.getByTestId("suggest-fill")).toBeDisabled();
    await expect(row(page, "Total solve")).toContainText(/\d+\.\d\d s/);
    await expect(page.getByTestId("unchecked-suggestions")).toContainText("7 marks are still unchecked suggestions");
    await shot(page, "29-review-suggested-marks");

    // Keep one as is, move another: both stop being "suggested".
    await page.getByRole("button", { name: "Keep suggested time for Cross complete" }).click();
    await expect(page.locator('.marker-row[data-boundary="cross"]')).not.toHaveAttribute("data-suggested", "true");
    await seekTo(page, times[6]! + 0.05);
    await page.getByRole("button", { name: /^Mark OLL complete at/ }).click();
    await expect(page.locator('.marker-row[data-boundary="oll"]')).not.toHaveAttribute("data-suggested", "true");
    await expect(page.getByTestId("unchecked-suggestions")).toContainText("5 marks are");

    // Flags survive a reload.
    await page.reload();
    await expect(page.locator('.marker-row[data-suggested="true"]')).toHaveCount(5);
    net.assertLocalOnly();
  });

  test("typed moves give step marks and cases from the cube's state", async ({ page }) => {
    const net = watchNetwork(page);
    await page.goto("/");
    await page.getByTestId("new-video-input").setInputFiles(MOTION);
    await expect(page.getByTestId("review-video")).toBeVisible();
    const solve = LABELLED_SOLVES[0]!;
    await page.getByTestId("scramble-input").fill(solve.scramble!);
    await page.getByTestId("scramble-save").click();

    const input = page.getByTestId("solution-input");
    const card = page.getByTestId("solution-card");

    // The labelled solve, every turn timed: 0.11 s a turn, a 0.4 s pause before each step.
    let t = 1.6;
    const times: number[] = [];
    const typed = solve.text
      .split("\n")
      .map((line) => {
        const [moves, label] = line.split("//");
        t += 0.4;
        return moves!.split(/\s+/).filter(Boolean).map((m) => {
          t = Math.round((t + 0.11) * 100) / 100;
          times.push(t);
          return `${m}@${t.toFixed(2)}`;
        }).join(" ") + ` // ${label}`;
      })
      .join("\n");
    const { expected } = readLabels(solve.text, (l) => l.split(/\s+/).filter(Boolean).length);
    await input.fill(typed);
    await page.getByTestId("solution-save").click();
    await expect(card).toContainText("Cross on white");
    await expect(page.getByTestId("solution-cases")).toContainText("OLL 27");
    await expect(page.getByTestId("solution-cases")).toContainText("T perm");
    await expect(page.getByTestId("solution-steps").locator("tbody tr")).toHaveCount(7);

    // Mark the start by hand; applying keeps it and fills every other boundary exactly.
    await seekTo(page, 1.9);
    await page.getByTestId("mark-next").click();
    await page.getByTestId("solution-apply").click();
    await expect(card.getByRole("status").filter({ hasText: "Marks, skips and cases set from the moves" })).toBeVisible();
    for (const [id, count] of Object.entries(expected)) {
      const time = times[count - 1]!;
      const text = `0:${time.toFixed(2).padStart(5, "0")}`;
      await expect(page.locator(`.marker-row[data-boundary="${id === "f2l" ? "f2l" : id}"]`), id).toContainText(text);
    }
    await expect(page.locator('.marker-row[data-suggested="true"]')).toHaveCount(0);
    await expect(page.locator("#oll-select")).toHaveValue("OLL-27");
    await expect(page.locator("#pll-select")).toHaveValue("PLL-T");
    await expect(row(page, "Total solve")).toContainText(`${(times[times.length - 1]! - 1.9).toFixed(2)} s`);
    await shot(page, "30-review-solution-moves");

    // A typo is pointed out.
    await page.getByTestId("solution-edit").click();
    await input.fill(solve.text.replace("U R U' R' // pair1", "U R U R' // pair1"));
    await page.getByTestId("solution-save").click();
    await expect(page.getByTestId("solution-repairs")).toContainText("move 9: U → U'");

    // A draft that can't be followed yet is kept as typed, with the reason, across a reload.
    await page.getByTestId("solution-edit").click();
    await input.fill("x2 F R' D2 Lw3");
    await page.getByTestId("solution-save").click();
    await expect(card.getByRole("alert")).toContainText(/"Lw3" isn't a move/);
    await page.reload();
    await page.getByTestId("solution-edit").click();
    await expect(input).toHaveValue("x2 F R' D2 Lw3");
    net.assertLocalOnly();
  });

  test("demo data is labelled, has no video, and is kept apart from user records", async ({ page }) => {
    const net = watchNetwork(page);
    await page.goto("/#/next");
    await expect(page.getByTestId("primary-rec")).toHaveAttribute("data-rule", "start-with-a-solve");
    await shot(page, "12-next-empty");
    await page.getByRole("button", { name: "Try demo data" }).click();
    await expect(page.getByText("Demo data", { exact: true })).toBeVisible();
    await expect(page.getByText("Based on sample data")).toBeVisible();
    await expect(page.getByTestId("primary-rec")).toHaveAttribute("data-rule", "repeated-mistakes");
    await expect(page.getByTestId("primary-rec")).toContainText("Make Jb perm reliable");
    await shot(page, "13-demo-next-step");
    await page.getByRole("link", { name: /Review a solve/ }).click();
    await expect(page.getByText("No video footage attached")).toBeVisible();
    // The demo's latest solve is compared with the two earlier sample solves.
    const demoSummary = page.getByTestId("solve-summary");
    await expect(demoSummary).toContainText("vs your average");
    await expect(page.getByTestId("summary-table").locator('tr[data-phase="f2l"]')).toContainText("−1.95 s vs 12.55 s");
    await expect(page.getByTestId("slowest-advice")).toContainText("Your earlier F2L average is 12.55 s over 2 reviewed solves");
    await expect(page.getByTestId("slowest-advice")).toContainText("Attach the video to play this section.");
    await demoSummary.screenshot({ path: join(SHOTS, "desktop-16-solve-summary-demo.png") });
    await shot(page, "14-demo-review");
    // Practising in demo mode writes to the demo store only.
    await page.getByRole("link", { name: /Next step/ }).click();
    await page.getByTestId("primary-action").click();
    await expect(page.getByTestId("training-summary")).toContainText("1 case: Jb");
    await page.getByRole("button", { name: "Exit demo" }).first().click();
    await expect(page.getByText("Demo data", { exact: true })).toBeHidden();
    const user = await page.evaluate(() => localStorage.getItem("cubeTrainerPrototype:user"));
    expect(user === null || !user.includes('"sample":true')).toBe(true);
    await page.getByRole("link", { name: /Next step/ }).click();
    await expect(page.getByTestId("primary-rec")).toHaveAttribute("data-rule", "start-with-a-solve");
    // Reset clears everything.
    await page.getByRole("link", { name: /History/ }).click();
    await page.getByTestId("reset-open").click();
    await shot(page, "15-reset-dialog");
    await page.getByTestId("reset-confirm").click();
    expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("cubeTrainerPrototype:")))).toEqual(
      expect.not.arrayContaining(["cubeTrainerPrototype:demo"]),
    );
    net.assertLocalOnly();
  });

  test("choose cases with past data, train by group, recognition drill", async ({ page }) => {
    const net = watchNetwork(page);
    await page.goto("/#/train");
    await expect(page.getByRole("heading", { name: "Trainer", level: 1 })).toBeVisible();
    await expect(page.getByTestId("start-training")).toBeDisabled();
    // Select a whole group (edges-only PLLs).
    await page.getByTestId("group-toggle-pll-edges").click();
    for (const id of ["PLL-Ua", "PLL-Ub", "PLL-H", "PLL-Z"]) await expect(page.getByTestId(`case-${id}`)).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("case-PLL-T")).toHaveAttribute("aria-pressed", "false");
    await expect(page.locator(".start-bar")).toContainText("4 PLL cases selected");
    await shot(page, "16-chooser-pll");
    await page.getByTestId("start-training").click();
    await expect(page.getByTestId("training-summary")).toContainText("4 cases: Ua, Ub, H, Z");

    // Two timed attempts, each on a fresh, solver-generated setup.
    const setup = page.getByTestId("setup-moves");
    const setups: string[] = [];
    for (let i = 0; i < 2; i++) {
      await expect(setup).not.toContainText("Generating", { timeout: 15_000 });
      setups.push((await setup.textContent())!.trim());
      await page.getByTestId("timer-pad").focus();
      await page.keyboard.down("Space");
      await expect(phase(page)).toHaveAttribute("data-phase", "ready", { timeout: 2000 });
      await page.keyboard.up("Space");
      await page.waitForTimeout(400 + i * 300);
      await page.keyboard.press("Space");
      await expect(phase(page)).toHaveAttribute("data-phase", "stopped");
      await page.keyboard.press("1");
    }
    expect(setups[0]).not.toBe(setups[1]);
    await expect(page.getByTestId("attempt-list").locator("li")).toHaveCount(2);
    await expect(page.getByTestId("session-summary")).toContainText("TPS average");

    // Back to the chooser: practised cases now show their results.
    await page.getByTestId("change-cases").click();
    await expect(page.getByTestId("set-overview")).toContainText("Timed attempts");
    await expect(page.getByTestId("group-stats-pll-edges")).toContainText("practised");
    await expect(page.getByTestId("group-stats-pll-edges")).toContainText("TPS");
    await page.getByTestId("preset-slowest-5").click();
    await expect(page.locator(".start-bar")).toContainText(/[12] PLL cases? selected/);

    // Recognition drill on the same group.
    await page.getByTestId("group-toggle-pll-edges").click();
    await page.getByTestId("mode-recognition").click();
    await page.getByTestId("start-training").click();
    await page.getByTestId("recog-start").click();
    await expect(page.getByRole("img", { name: /Recognition case/ })).toBeVisible();
    await shot(page, "17-recognition");
    await page.getByTestId("answer-PLL-H").click();
    await expect(page.getByTestId("recog-result")).toBeVisible();
    const actual = await page.getByTestId("recog-view").getAttribute("data-case");
    await expect(page.getByTestId("recog-result")).toContainText(actual === "PLL-H" ? "Correct" : "It was");
    await expect(page.getByTestId("recog-summary")).toContainText("1 answers");
    await page.getByTestId("recog-next").click();
    await expect(page.getByTestId("recog-result")).toBeHidden();
    net.assertLocalOnly();
  });

  test("algorithm library, own algorithm check, and stats", async ({ page }) => {
    const net = watchNetwork(page);
    await page.goto("/#/algs?set=OLL");
    await expect(page.getByRole("heading", { name: "Algorithms", level: 1 })).toBeVisible();
    await expect(page.getByRole("heading", { name: /All edges oriented/ })).toBeVisible();
    await expect(page.locator(".alg-card")).toHaveCount(57);
    await shot(page, "18-oll-library");
    await page.getByTestId("status-OLL-27").selectOption("learning");
    await page.getByTestId("alg-card-OLL-27").click();
    await expect(page.getByRole("heading", { name: /OLL 27/ })).toBeVisible();

    // A wrong algorithm is explained.
    await page.getByTestId("own-alg-input").fill("R U2 R' U' R U' R'");
    await page.getByTestId("own-alg-check").click();
    await expect(page.getByTestId("eval-result")).toHaveAttribute("data-verdict", "invalid");
    await expect(page.getByTestId("eval-result")).toContainText("solves OLL 26 (Antisune), not OLL 27");
    // Unreadable notation is explained.
    await page.getByTestId("own-alg-input").fill("R U Q");
    await page.getByTestId("own-alg-check").click();
    await expect(page.getByRole("alert").filter({ hasText: "standard notation" })).toBeVisible();
    // A valid algorithm from another angle is accepted, compared, saved and used.
    await page.getByTestId("own-alg-input").fill("y' R' U2 R U R' U R");
    await page.getByTestId("own-alg-check").click();
    await expect(page.getByTestId("eval-result")).toContainText("Solves OLL 27");
    await expect(page.getByTestId("eval-result")).toContainText(/Same length as the reference|shorter|longer/);
    await shot(page, "19-own-alg-check");
    await page.getByTestId("own-alg-use").click();
    await expect(page.getByTestId("alg-options").locator(".alg-option.is-using")).toContainText("y' R' U2 R U R' U R");
    await shot(page, "20-case-detail");

    // The trainer then hints and counts TPS with the user's algorithm.
    await page.getByTestId("practise-case").click();
    await page.getByTestId("toggle-hint").click();
    await expect(page.getByTestId("algorithm")).toHaveText("y' R' U2 R U R' U R");
    await expect(page.locator("#case-hint")).toContainText("Your own algorithm · 7 moves (STM)");

    // Stats with demo data: grouped analysis, highlights, chart and table.
    await page.goto("/#/next");
    await page.getByRole("button", { name: "Exit demo" }).count().then(async (n) => n === 0 && (await page.getByRole("button", { name: "Try demo data" }).click()));
    await page.getByRole("link", { name: "Stats" }).click();
    await expect(page.getByTestId("stats-kpis")).toContainText("3/21");
    await expect(page.getByTestId("group-table")).toContainText("Adjacent corner swap");
    await expect(page.getByTestId("highlight-least-reliable")).toContainText("Jb perm");
    await expect(page.getByTestId("highlight-hardest-to-recognise")).toContainText(/Jb perm|Ub perm/);
    // Demo recognition was partly colour neutral: results split by top colour.
    await expect(page.getByTestId("color-table")).toContainText("Recognition is slowest with white on top (1.72 s) and fastest with yellow (1.46 s).");
    await page.locator(".bar").first().hover();
    await expect(page.locator(".bar-tip").first()).toBeVisible();
    await shot(page, "21-stats-pll");
    await page.getByRole("button", { name: "Show as table" }).first().click();
    await expect(page.getByTestId("case-table").first()).toContainText("TPS");
    await page.getByTestId("stats-set-OLL").click();
    await expect(page.getByTestId("stats-kpis")).toContainText("3/57");
    await shot(page, "22-stats-oll");
    net.assertLocalOnly();
  });

  test("colour-neutral recognition and timed drill", async ({ page }) => {
    const net = watchNetwork(page);
    await page.goto("/#/train?set=PLL");
    await page.getByTestId("group-toggle-pll-edges").click();
    await page.getByTestId("mode-recognition").click();
    // Default is yellow only; switch to white only.
    await expect(page.getByTestId("top-yellow")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("top-white")).toHaveAttribute("aria-pressed", "false");
    await page.getByTestId("top-white").click();
    await page.getByTestId("top-yellow").click();
    await expect(page.getByTestId("top-yellow")).toHaveAttribute("aria-pressed", "false");
    // The last colour can't be switched off (marked disabled; a forced click changes nothing).
    await expect(page.getByTestId("top-white")).toBeDisabled();
    await page.getByTestId("top-white").click({ force: true });
    await expect(page.getByTestId("top-white")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".mode-explain")).toContainText("each case is shown with white on top");
    await shot(page, "23-chooser-colours");
    await page.getByTestId("start-training").click();
    await expect(page).toHaveURL(/top=white/);
    await expect(page.getByTestId("training-summary")).toContainText("Top: White");
    await page.getByTestId("recog-start").click();
    for (let i = 0; i < 3; i++) {
      await expect(page.getByTestId("recog-view")).toHaveAttribute("data-top", "white");
      await expect(page.getByRole("img", { name: /white on top and (green|blue|orange|red) in front/ })).toBeVisible();
      await expect(page.getByTestId("recog-colors")).toContainText("White top");
      if (i === 0) await shot(page, "24-recognition-white");
      await page.getByTestId("answer-PLL-Z").click();
      await page.getByTestId("recog-next").click();
    }
    await expect(page.locator(".attempt-list .swatch").first()).toHaveAttribute("aria-label", "white on top:");

    // Any colour: several top colours come up and the session splits results by colour.
    await page.getByTestId("change-cases").click();
    await page.getByTestId("top-preset-any-colour").click();
    for (const col of ["yellow", "white", "green", "blue", "orange", "red"]) await expect(page.getByTestId(`top-${col}`)).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("top-white")).toContainText(/\d+%/); // past accuracy with white on top
    await page.getByTestId("start-training").click();
    await page.getByTestId("recog-start").click();
    const tops = new Set<string>();
    for (let i = 0; i < 12; i++) {
      tops.add((await page.getByTestId("recog-view").getAttribute("data-top"))!);
      await page.getByTestId("answer-PLL-H").click();
      await page.getByTestId("recog-next").click();
    }
    expect(tops.size).toBeGreaterThan(1);
    await expect(page.getByTestId("recog-by-color")).toBeVisible();

    // Timed drill: told how to hold the cube; the hint diagram is drawn in those colours.
    await page.goto("/#/train?set=PLL&cases=PLL-T&top=red&go=1");
    const hold = page.getByTestId("hold-colors");
    await expect(hold).toHaveAttribute("data-top", "red");
    await expect(hold).toContainText(/red on top and (yellow|white|green|blue) in front/);
    await expect(page.getByTestId("setup-moves")).not.toContainText("Generating", { timeout: 15_000 });
    await page.getByTestId("toggle-hint").click();
    await expect(page.getByRole("img", { name: /T perm diagram.*The top face is all red/ })).toBeVisible();
    await shot(page, "25-timed-red-top");
    await page.getByTestId("timer-pad").focus();
    await page.keyboard.down("Space");
    await expect(phase(page)).toHaveAttribute("data-phase", "ready", { timeout: 2000 });
    await page.keyboard.up("Space");
    await page.waitForTimeout(500);
    await page.keyboard.press("Space");
    await page.keyboard.press("1");

    await page.getByRole("link", { name: "Stats" }).click();
    const table = page.getByTestId("color-table");
    for (const col of tops) await expect(table).toContainText(col.charAt(0).toUpperCase() + col.slice(1));
    // White: 3 answers from the white-only run plus any from the mixed run.
    await expect(table.getByRole("row", { name: /White/ }).getByRole("cell").first()).toHaveText(/^\d+\/([3-9]|\d{2,})$/); // at least 3 answers
    await expect(table.getByRole("row", { name: /Red/ }).getByRole("cell").nth(3)).toHaveText("1"); // one timed attempt with red on top
    await shot(page, "26-stats-colours");
    net.assertLocalOnly();
  });

  test("malformed stored data is reported, backed up and not fatal", async ({ page }) => {
    await page.addInitScript(() => {
      if (!sessionStorage.getItem("seeded")) {
        localStorage.setItem("cubeTrainerPrototype:user", "{definitely not json");
        sessionStorage.setItem("seeded", "1");
      }
    });
    await page.goto("/");
    await expect(page.getByText("Saved data couldn't be read")).toBeVisible();
    const keys = await page.evaluate(() => Object.keys(localStorage));
    expect(keys.some((k) => k.startsWith("cubeTrainerPrototype:user:unreadable-"))).toBe(true);
    await expect(page.getByRole("heading", { name: "Open a solve video" })).toBeVisible();
  });
});

test.describe("mobile", () => {
  test.skip(({ isMobile }) => !isMobile, "mobile only");

  test("touch timing, layouts and no horizontal overflow", async ({ page }) => {
    const net = watchNetwork(page);
    await page.goto("/#/train?set=PLL&cases=PLL-T&go=1");
    await expect(page.getByTestId("setup-moves")).not.toContainText("Generating", { timeout: 15_000 });
    await page.getByTestId("toggle-hint").tap();
    await expect(page.getByTestId("current-case")).toContainText("T perm");
    await shot(page, "01-trainer");
    const pad = page.getByTestId("timer-pad");
    const touch = { pointerType: "touch", pointerId: 7, isPrimary: true, button: 0, buttons: 1 };
    await pad.dispatchEvent("pointerdown", touch);
    await expect(pad).toHaveAttribute("data-phase", "ready", { timeout: 2000 });
    await pad.dispatchEvent("pointerup", { ...touch, buttons: 0 });
    await expect(pad).toHaveAttribute("data-phase", "running");
    await page.waitForTimeout(600);
    await pad.dispatchEvent("pointerdown", touch);
    await expect(pad).toHaveAttribute("data-phase", "stopped");
    await pad.dispatchEvent("pointerup", { ...touch, buttons: 0 });
    await expect(pad).toHaveAttribute("data-phase", "stopped");
    await shot(page, "02-trainer-stopped");
    await page.getByTestId("verdict-success").tap();
    await expect(page.getByTestId("attempt-list").locator("li")).toHaveCount(1);
    // Touch cancel while running interrupts instead of saving.
    await pad.dispatchEvent("pointerdown", touch);
    await expect(pad).toHaveAttribute("data-phase", "ready", { timeout: 2000 });
    await pad.dispatchEvent("pointerup", { ...touch, buttons: 0 });
    await pad.dispatchEvent("pointercancel", touch);
    await expect(pad).toHaveAttribute("data-phase", "interrupted");
    await expect(page.getByTestId("attempt-list").locator("li")).toHaveCount(1);

    const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
    expect(await noOverflow()).toBe(true);

    await page.getByRole("link", { name: /Review a solve/ }).tap();
    await page.getByTestId("new-video-input").setInputFiles(VIDEO);
    await expect(page.getByTestId("review-video")).toBeVisible();
    await markNextAt(page, 0.5, "Solve start");
    await markNextAt(page, 1.5, "Cross complete");
    expect(await noOverflow()).toBe(true);
    // Partial marks: only the cross is known; the rest is unknown, and no slowest phase is claimed.
    await expect(page.getByTestId("phase-stub-end")).toBeVisible();
    await expect(page.getByTestId("slowest-pending")).toContainText("Can't be named from these marks yet");
    await expect(page.getByTestId("summary-table").locator('tr[data-phase="pll"]')).toContainText("Not available: needs");
    await page.getByTestId("solve-summary").scrollIntoViewIfNeeded();
    await page.getByTestId("solve-summary").screenshot({ path: join(SHOTS, "mobile-11-solve-summary-partial.png") });
    await shot(page, "03-review");
    // Motion suggestions fit the phone screen too (this clip isn't solve-like, so either result is fine).
    await page.getByTestId("suggest-scan").tap();
    await expect(page.getByTestId("suggest-list").or(page.getByText("No suggestions"))).toBeVisible({ timeout: 30_000 });
    expect(await noOverflow()).toBe(true);
    await page.getByTestId("suggest-card").scrollIntoViewIfNeeded();
    await page.getByTestId("suggest-card").screenshot({ path: join(SHOTS, "mobile-10-suggestions.png") });
    await page.getByRole("link", { name: /Next step/ }).tap();
    expect(await noOverflow()).toBe(true);
    await expect(page.getByTestId("primary-rec")).toHaveAttribute("data-rule", "complete-review");
    await shot(page, "04-next-step");
    await page.getByRole("link", { name: /History/ }).tap();
    expect(await noOverflow()).toBe(true);
    await shot(page, "05-history");

    // Chooser, algorithm library, case detail and stats fit the screen too.
    await page.getByRole("link", { name: "Trainer" }).tap(); // the nav link opens the case chooser
    await expect(page.getByTestId("set-overview")).toContainText("1/21");
    expect(await noOverflow()).toBe(true);
    await shot(page, "06-chooser");
    await page.getByRole("link", { name: "Algorithms" }).tap();
    await page.getByTestId("algs-set-OLL").tap();
    await expect(page.getByTestId("alg-card-OLL-27")).toBeVisible();
    expect(await noOverflow()).toBe(true);
    await shot(page, "07-oll-library");
    await page.getByTestId("alg-card-OLL-27").tap();
    await expect(page.getByRole("heading", { name: /OLL 27/ })).toBeVisible();
    expect(await noOverflow()).toBe(true);
    await shot(page, "08-case-detail");
    await page.getByRole("link", { name: "Stats" }).tap();
    await expect(page.getByTestId("stats-kpis")).toContainText("1/21");
    expect(await noOverflow()).toBe(true);
    await shot(page, "09-stats");
    net.assertLocalOnly();
  });
});
