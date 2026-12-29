/**
 * Scan a picture of a scramble or a move list (a screenshot of a timer, a
 * photo of a screen) in the browser. The image is decoded on the device and
 * dropped afterwards; nothing about it is stored or sent anywhere.
 */
import { fromRGBA } from "./image";
import { readImage, type ImageReading } from "./reader";
import { buildTemplates } from "./templates";
import { formatMiB } from "../videoFile";

/** Largest image accepted for a scan. */
export const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
/** Images are shrunk to at most this many pixels on the long side before reading. */
const MAX_SIDE = 2400;

export type ImageFileCheck = { ok: true } | { ok: false; message: string };

export function checkImageFile(file: { name: string; type: string; size: number }): ImageFileCheck {
  if (!file.type.startsWith("image/")) return { ok: false, message: `"${file.name}" isn't an image. Choose a screenshot or photo (PNG, JPEG, WebP …).` };
  if (file.size > MAX_IMAGE_BYTES) return { ok: false, message: `"${file.name}" is ${formatMiB(file.size)}, over the ${formatMiB(MAX_IMAGE_BYTES)} limit for an image. Crop it to the moves and try again.` };
  return { ok: true };
}

export async function scanImageFile(file: Blob): Promise<ImageReading> {
  const bmp = await createImageBitmap(file);
  try {
    const f = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * f));
    const h = Math.max(1, Math.round(bmp.height * f));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(bmp, 0, 0, w, h);
    const g = fromRGBA(ctx.getImageData(0, 0, w, h).data, w, h);
    // Let the page paint "Reading…" before the (synchronous) work starts.
    await new Promise((r) => setTimeout(r, 0));
    return readImage(g, buildTemplates());
  } finally {
    bmp.close();
  }
}
