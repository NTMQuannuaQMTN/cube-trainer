import { generateSetup, type GeneratedSetup } from "./setup";
import type { TrainingCase } from "./cases";

/** Main-thread side of the solver worker. Created on first use; local only. */
let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, { resolve: (s: string) => void; reject: (e: Error) => void; timer: number }>();

function failAll(message: string) {
  for (const [id, p] of pending) {
    clearTimeout(p.timer);
    p.reject(new Error(message));
    pending.delete(id);
  }
  worker?.terminate();
  worker = null;
}

function getWorker(): Worker {
  if (worker) return worker;
  const w = new Worker(new URL("./setupWorker.ts", import.meta.url), { type: "module" });
  w.onmessage = (e: MessageEvent<{ id: number; solution?: string; error?: string }>) => {
    const p = pending.get(e.data.id);
    if (!p) return;
    pending.delete(e.data.id);
    clearTimeout(p.timer);
    if (e.data.error !== undefined || e.data.solution === undefined) p.reject(new Error(e.data.error ?? "No solution"));
    else p.resolve(e.data.solution);
  };
  w.onerror = () => failAll("The setup generator couldn't start in this browser.");
  worker = w;
  return w;
}

export function solveInWorker(facelets: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    const timer = window.setTimeout(() => {
      pending.delete(id);
      reject(new Error("The setup generator took too long."));
    }, 15_000);
    pending.set(id, { resolve, reject, timer });
    try {
      getWorker().postMessage({ id, facelets });
    } catch (e) {
      clearTimeout(timer);
      pending.delete(id);
      reject(e instanceof Error ? e : new Error(String(e)));
    }
  });
}

export function makeSetup(c: TrainingCase, avoid: readonly string[]): Promise<GeneratedSetup> {
  return generateSetup(c, solveInWorker, Math.random, avoid);
}
