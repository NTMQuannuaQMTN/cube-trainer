/*!
 * min2phase (two-phase 3x3x3 solver), bundled into this worker.
 * Source: https://github.com/cs0x7f/min2phase, as vendored by cubing.js
 * (src/cubing/vendor/mit/cs0x7f/min2phase). Dual-licensed GPLv3 / MIT; used here under MIT:
 *
 * Copyright (c) 2023 Chen Shuang
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
/**
 * Web worker running the two-phase solver off the main thread.
 * "min2phase" is an alias (vite.config.ts) for the min2phase solver module
 * that ships inside the cubing.js package (MIT-licensed vendor code).
 */
import { initialize, solvePattern } from "min2phase";

interface Request {
  id: number;
  facelets: string;
}

const ctx = self as unknown as {
  onmessage: ((e: MessageEvent<Request>) => void) | null;
  postMessage(message: unknown): void;
};

let ready = false;

ctx.onmessage = (e) => {
  const { id, facelets } = e.data;
  try {
    if (!ready) {
      initialize();
      ready = true;
    }
    const solution = solvePattern(facelets);
    if (typeof solution !== "string" || /error/i.test(solution)) throw new Error(`Solver rejected the state (${String(solution)})`);
    ctx.postMessage({ id, solution });
  } catch (err) {
    ctx.postMessage({ id, error: err instanceof Error ? err.message : String(err) });
  }
};
