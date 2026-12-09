import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const ARTIFACTS = join(process.cwd(), "tests/e2e/.artifacts");
const VIDEO = join(ARTIFACTS, "synthetic-solve.webm");
const RENAMED = join(ARTIFACTS, "renamed-copy.webm");
const SHOTS = process.env.SCREENSHOT_DIR ?? join(ARTIFACTS, "screenshots");
mkdirSync(SHOTS, { recursive: true });

const ORIGIN = "http://127.0.0.1:4917";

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
    await expect(page.getByTestId("current-time")).toContainText("/ 0:08.");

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
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "must come after Solve start" })).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    // Timestamps past the end of the video are rejected.
    await page.getByRole("button", { name: "Edit time for Solve complete" }).click();
    await page.getByLabel("Time for Solve complete").fill("9.5");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "past the end of the video" })).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    // Remove and re-enter a marker by typing.
    await page.getByRole("button", { name: "Remove F2L pair 1 complete" }).click();
    await expect(page.locator('[data-boundary="pair1"]')).toContainText("Not marked");
    await page.getByRole("button", { name: "Edit time for F2L pair 1 complete" }).click();
    await page.getByLabel("Time for F2L pair 1 complete").fill("2.2");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.locator('[data-boundary="pair1"]')).toContainText("0:02.20");

    // 3. Breakdown: measured where marked, unknown where not.
    await expect(row(page, "Cross")).toContainText("1.10 s");
    await expect(row(page, "F2L (total)")).toContainText("2.80 s");
    await expect(row(page, "Pair 1")).toContainText("0.60 s");
    await expect(row(page, "Pair 2")).toContainText("unknown");
    await expect(row(page, "Pair 3")).toContainText("unknown");
    await expect(row(page, "Pair 4")).toContainText("unknown");
    await expect(row(page, "Total solve")).toContainText("7.10 s");
    await expect(page.getByText("Manually marked estimates")).toBeVisible();

    // PLL case chosen manually.
    await page.getByLabel("PLL case").selectOption("case:Jb");
    await expect(row(page, "PLL case")).toContainText("Jb perm");
    await seekTo(page, 1.0);
    await shot(page, "02-review-annotated");

    // 4. Confirm → one prioritised next step.
    await page.getByTestId("confirm-review").click();
    await expect(page.getByRole("heading", { name: "Suggested next step", level: 1 })).toBeVisible();
    const primary = page.getByTestId("primary-rec");
    await expect(primary).toHaveAttribute("data-rule", "practise-solve-pll");
    await expect(primary).toContainText("Practise Jb perm");
    await expect(primary).toContainText("Tentative");
    await expect(primary).toContainText("PLL marked as Jb perm; PLL stage 1.80 s (manually marked)");
    await expect(primary).toContainText("Sample: 1 reviewed solve");
    await expect(page.getByText("Rule-based coaching")).toBeVisible();
    await shot(page, "03-next-step");

    // 5. Recommendation opens the drill with the case pre-selected.
    await page.getByTestId("primary-action").click();
    await expect(page).toHaveURL(/#\/train\?cases=Jb&from=practise-solve-pll/);
    await expect(page.getByTestId("current-case")).toHaveText("Jb perm");
    await expect(page.getByTestId("chip-Jb")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("chip-T")).toHaveAttribute("aria-pressed", "false");
    await expect(page.getByText("Opened from your suggested next step")).toBeVisible();
    await expect(page.getByTestId("setup-moves")).toHaveText("U R U R2 F' R U R U' R' F R U' R'");
    await expect(page.getByTestId("algorithm")).toBeHidden();
    await shot(page, "04-trainer-ready");

    // Space on a focused button keeps native behaviour and does not start the timer.
    await page.getByRole("button", { name: "Show algorithm" }).focus();
    await page.keyboard.press("Space");
    await expect(page.getByTestId("algorithm")).toBeVisible();
    await expect(phase(page)).toHaveAttribute("data-phase", "idle");
    await page.getByRole("button", { name: "Hide algorithm" }).click(); // mouse click moves focus to the timer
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
    await shot(page, "14-demo-review");
    // Practising in demo mode writes to the demo store only.
    await page.getByRole("link", { name: /Next step/ }).click();
    await page.getByTestId("primary-action").click();
    await expect(page.getByTestId("current-case")).toHaveText("Jb perm");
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
    await page.goto("/#/train?cases=T");
    await expect(page.getByTestId("current-case")).toHaveText("T perm");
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
    await shot(page, "03-review");
    await page.getByRole("link", { name: /Next step/ }).tap();
    expect(await noOverflow()).toBe(true);
    await expect(page.getByTestId("primary-rec")).toHaveAttribute("data-rule", "complete-review");
    await shot(page, "04-next-step");
    await page.getByRole("link", { name: /History/ }).tap();
    expect(await noOverflow()).toBe(true);
    await shot(page, "05-history");
    net.assertLocalOnly();
  });
});
