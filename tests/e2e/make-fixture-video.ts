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
