/**
 * Generates a synthetic "solve" video for browser tests: a canvas animation
 * with a running clock and coloured stage labels, recorded by Playwright.
 * No real footage, no network.
 */
import { chromium } from "@playwright/test";
import { existsSync, mkdirSync, renameSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

export async function makeFixtureVideo(outDir: string, seconds = 9, size: { width: number; height: number } = { width: 640, height: 360 }, name = "synthetic-solve.webm"): Promise<string> {
  const { width: W, height: H } = size;
  const out = join(outDir, name);
  if (existsSync(out)) return out;
  mkdirSync(outDir, { recursive: true });
  const tmp = join(outDir, "rec-tmp");
  rmSync(tmp, { recursive: true, force: true });
  const browser = await chromium.launch({ channel: "chrome" });
  const context = await browser.newContext({ viewport: { width: W, height: H }, recordVideo: { dir: tmp, size: { width: W, height: H } } });
  const page = await context.newPage();
  await page.setContent(`<html><body style="margin:0;background:#111"><canvas id="c" width="${W}" height="${H}"></canvas><script>
    const c = document.getElementById('c').getContext('2d');
    const stages = [['Inspection','#555'],['Cross','#e33'],['F2L','#3a3'],['OLL','#fd0'],['PLL','#36f'],['Solved','#fff']];
    const W = ${W}, H = ${H}; const t0 = performance.now();
    function draw(){ const t=(performance.now()-t0)/1000; const s=stages[Math.min(5,Math.floor(t/1.5))];
      c.fillStyle='#111'; c.fillRect(0,0,W,H); c.fillStyle=s[1]; c.fillRect(W/2-100,H/2-120,200,200);
      c.fillStyle='#fff'; c.font='bold 36px monospace'; c.fillText(t.toFixed(2)+' s',W/2-80,H/2+130); c.fillText(s[0],20,50);
      c.fillStyle='#e33'; c.fillRect(0,0,W,8); c.fillRect(0,H-8,W,8);
      requestAnimationFrame(draw);} draw();
  </script></body></html>`);
  await page.waitForTimeout(seconds * 1000);
  await context.close();
  await browser.close();
  const file = readdirSync(tmp).find((f) => f.endsWith(".webm"));
  if (!file) throw new Error("No video recorded");
  renameSync(join(tmp, file), out);
  rmSync(tmp, { recursive: true, force: true });
  return out;
}

/**
 * When the motion fixture turns and pauses (seconds from when its page starts
 * drawing). Proportions follow a typical CFOP solve.
 */
export const MOTION_PLAN = {
  start: 2.5,
  pauses: [
    [3.8, 4.15], // cross
    [5.2, 5.45], // pair 1
    [6.5, 6.8], // pair 2
    [7.7, 7.95], // pair 3
    [8.9, 9.3], // F2L
    [10.5, 10.9], // OLL
  ] as [number, number][],
  end: 12.5,
  length: 14,
};

/**
 * A clip whose movement looks like a solve: still, then busy "turning" with
 * short still pauses, then still again. For the motion-suggestion test.
 */
export async function makeMotionFixture(outDir: string): Promise<string> {
  const out = join(outDir, "motion-solve.webm");
  if (existsSync(out)) return out;
  mkdirSync(outDir, { recursive: true });
  const tmp = join(outDir, "rec-motion-tmp");
  rmSync(tmp, { recursive: true, force: true });
  const browser = await chromium.launch({ channel: "chrome" });
  const context = await browser.newContext({ viewport: { width: 640, height: 360 }, recordVideo: { dir: tmp, size: { width: 640, height: 360 } } });
  const page = await context.newPage();
  await page.setContent(`<html><body style="margin:0;background:#222"><canvas id="c" width="640" height="360"></canvas><script>
    const plan = ${JSON.stringify(MOTION_PLAN)};
    const c = document.getElementById('c').getContext('2d');
    const cols = ['#ffd500','#fff','#00a651','#0b5fd6','#ff7a00','#d7192a'];
    let seed = 7; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    function still(){ c.fillStyle='#222'; c.fillRect(0,0,640,360); c.fillStyle='#444'; c.fillRect(200,60,240,240); }
    const t0 = performance.now();
    function draw(){
      const t = (performance.now() - t0) / 1000;
      const turning = t >= plan.start && t < plan.end && !plan.pauses.some(([a,b]) => t >= a && t < b);
      if (turning) { for (let i = 0; i < 60; i++) { c.fillStyle = cols[(rnd()*6)|0]; c.fillRect(120 + rnd()*360, 20 + rnd()*280, 40, 40); } }
      else if (!draw.wasStill) still();
      draw.wasStill = !turning;
      requestAnimationFrame(draw);
    }
    still(); draw();
  </script></body></html>`);
  await page.waitForTimeout(MOTION_PLAN.length * 1000);
  await context.close();
  await browser.close();
  const file = readdirSync(tmp).find((f) => f.endsWith(".webm"));
  if (!file) throw new Error("No video recorded");
  renameSync(join(tmp, file), out);
  rmSync(tmp, { recursive: true, force: true });
  return out;
}
