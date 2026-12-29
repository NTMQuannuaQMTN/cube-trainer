/**
 * Checks on a chosen video file, made before anything is read from it.
 *
 * The file itself is never stored: it is played from an object URL and only
 * its metadata is kept. The size cap keeps the browser from being asked to
 * decode and scan a huge file; it is a default chosen for this prototype
 * (a minute of 4K phone video is roughly 350–400 MiB, a 1080p solve clip
 * usually far less) and can be changed here.
 */

/** Largest video file accepted, in bytes: 250 MiB. */
export const MAX_VIDEO_BYTES = 250 * 1024 * 1024;

const MIB = 1024 * 1024;

/** "312.4 MiB"; small files in KiB. Whole numbers of MiB drop the decimal ("250 MiB"). */
export function formatMiB(bytes: number): string {
  if (bytes < MIB) return `${Math.max(1, Math.round(bytes / 1024))} KiB`;
  const m = bytes / MIB;
  return Number.isInteger(m) ? `${m} MiB` : `${m.toFixed(1)} MiB`;
}

export type VideoFileCheck = { ok: true } | { ok: false; reason: "not-video" | "too-large"; message: string };

/**
 * Is this file one the review page will open? Only the name, type and size
 * are looked at; nothing is read from the file. An empty type is allowed
 * (some systems don't report one for .mov/.mkv); the player then decides.
 */
export function checkVideoFile(file: { name: string; type: string; size: number }, maxBytes: number = MAX_VIDEO_BYTES): VideoFileCheck {
  if (file.type && !file.type.startsWith("video/")) {
    return { ok: false, reason: "not-video", message: `"${file.name}" doesn't look like a video file.` };
  }
  if (file.size > maxBytes) {
    return {
      ok: false,
      reason: "too-large",
      message: `"${file.name}" is ${formatMiB(file.size)} (${file.size.toLocaleString("en-US")} bytes), over the ${formatMiB(maxBytes)} limit for a video here. Nothing was read from it. Trim the clip to just the solve, or re-export it at a lower resolution or bitrate, then choose it again.`,
    };
  }
  return { ok: true };
}
