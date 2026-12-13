/**
 * Measure frame-to-frame motion of a local video, in the browser.
 * Frames are shrunk to a small greyscale image and compared; nothing is stored
 * or sent anywhere. Plays the clip muted at high speed and samples every frame
 * the browser presents; falls back to stepping through by seeking where frame
 * callbacks are unavailable.
 */
import type { MotionSample } from "./motion";

const SCAN_WIDTH = 64;
/** 2× keeps roughly every frame of a 25–30 fps clip, so short pauses aren't skipped. */
const SCAN_RATE = 2;
const SEEK_FPS = 8;
const STALL_MS = 8000;

export interface ScanOptions {
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

type FrameVideo = HTMLVideoElement & {
  requestVideoFrameCallback?: (cb: (now: number, meta: { mediaTime: number }) => void) => number;
  cancelVideoFrameCallback?: (id: number) => void;
};

/** `video` must already have the clip's src; it is played muted and left paused at the end. */
export async function scanMotion(video: HTMLVideoElement, opts: ScanOptions = {}): Promise<MotionSample[]> {
  const v = video as FrameVideo;
  v.muted = true;
  v.playsInline = true;
  if (v.readyState < 1) await once(v, "loadedmetadata", opts.signal);
  const duration = v.duration;
  if (!Number.isFinite(duration) || duration <= 0) throw new Error("The video's length couldn't be read.");
  const w = SCAN_WIDTH;
  const h = Math.max(8, Math.round((SCAN_WIDTH * (v.videoHeight || 9)) / (v.videoWidth || 16)));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("This browser can't read video frames.");

  let prev: Float32Array | null = null;
  const samples: MotionSample[] = [];
  const grab = (t: number) => {
    ctx.drawImage(v, 0, 0, w, h);
    const px = ctx.getImageData(0, 0, w, h).data;
    const grey = new Float32Array(w * h);
    for (let i = 0; i < grey.length; i++) grey[i] = 0.299 * px[i * 4]! + 0.587 * px[i * 4 + 1]! + 0.114 * px[i * 4 + 2]!;
    if (prev) {
      let sum = 0;
      for (let i = 0; i < grey.length; i++) sum += Math.abs(grey[i]! - prev[i]!);
      samples.push({ t, e: sum / grey.length });
    }
    prev = grey;
  };

  if (typeof v.requestVideoFrameCallback === "function") {
    v.currentTime = 0;
    await waitSeeked(v, opts.signal);
    await new Promise<void>((resolve, reject) => {
      let handle = 0;
      let lastProgress = Date.now();
      const stall = window.setInterval(() => {
        if (Date.now() - lastProgress > STALL_MS) finish(new Error("The video stopped playing during the scan."));
      }, 1000);
      const finish = (err?: Error) => {
        window.clearInterval(stall);
        v.cancelVideoFrameCallback?.(handle);
        v.removeEventListener("ended", onEnded);
        opts.signal?.removeEventListener("abort", onAbort);
        v.pause();
        if (err) reject(err);
        else resolve();
      };
      const onEnded = () => finish();
      const onAbort = () => finish(new DOMException("Scan cancelled", "AbortError"));
      const onFrame = (_now: number, meta: { mediaTime: number }) => {
        lastProgress = Date.now();
        grab(meta.mediaTime);
        opts.onProgress?.(Math.min(1, meta.mediaTime / duration));
        handle = v.requestVideoFrameCallback!(onFrame);
      };
      v.addEventListener("ended", onEnded);
      opts.signal?.addEventListener("abort", onAbort);
      handle = v.requestVideoFrameCallback!(onFrame);
      try {
        v.playbackRate = SCAN_RATE;
      } catch {
        v.playbackRate = 2;
      }
      v.play().catch((e: unknown) => finish(e instanceof Error ? e : new Error("The browser refused to play the video.")));
    });
  } else {
    for (let t = 0; t <= duration; t += 1 / SEEK_FPS) {
      if (opts.signal?.aborted) throw new DOMException("Scan cancelled", "AbortError");
      v.currentTime = t;
      await waitSeeked(v, opts.signal);
      grab(t);
      opts.onProgress?.(t / duration);
    }
  }
  opts.onProgress?.(1);
  return samples;
}

function once(el: HTMLElement, type: string, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(new DOMException("Scan cancelled", "AbortError"));
    signal?.addEventListener("abort", onAbort, { once: true });
    el.addEventListener(
      type,
      () => {
        signal?.removeEventListener("abort", onAbort);
        resolve();
      },
      { once: true },
    );
  });
}

function waitSeeked(v: HTMLVideoElement, signal?: AbortSignal): Promise<void> {
  return v.seeking ? once(v, "seeked", signal) : Promise.resolve();
}
