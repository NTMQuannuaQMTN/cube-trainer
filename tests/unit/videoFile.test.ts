/**
 * The video file-size cap. File sizes here are MOCKED (plain objects with a
 * size field): no 250 MiB file is created. checkVideoFile only reads name,
 * type and size, which is what makes mocking them a faithful test.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkVideoFile, formatMiB, MAX_VIDEO_BYTES } from "../../src/review/videoFile";

const MiB = 1024 * 1024;
const mocked = (size: number, type = "video/mp4", name = "solve.mp4") => ({ name, type, size });

describe("video size cap (mocked sizes)", () => {
  it("is one named constant: 250 MiB", () => {
    expect(MAX_VIDEO_BYTES).toBe(250 * MiB);
    expect(formatMiB(MAX_VIDEO_BYTES)).toBe("250 MiB");
  });

  it("accepts a file just under the cap (mocked size)", () => {
    expect(checkVideoFile(mocked(MAX_VIDEO_BYTES - 1))).toEqual({ ok: true });
  });

  it("accepts a file exactly at the cap (mocked size)", () => {
    expect(checkVideoFile(mocked(MAX_VIDEO_BYTES))).toEqual({ ok: true });
  });

  it("rejects a file one byte over the cap, naming the cap, the actual size and what to do (mocked size)", () => {
    const r = checkVideoFile(mocked(MAX_VIDEO_BYTES + 1, "video/quicktime", "IMG_3776.mov"));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toBe("too-large");
    expect(r.message).toContain('"IMG_3776.mov"');
    expect(r.message).toContain("250 MiB limit");
    expect(r.message).toContain("262,144,001 bytes");
    expect(r.message).toMatch(/Trim the clip/);
    expect(r.message).toMatch(/re-export/);
    expect(r.message).toContain("Nothing was read from it");
  });

  it("reports a large file's size in MiB (mocked size)", () => {
    const r = checkVideoFile(mocked(312.4 * MiB));
    expect(!r.ok && r.message).toContain("312.4 MiB");
  });

  it("still rejects files that aren't videos (regression), whatever their size", () => {
    for (const size of [10, MAX_VIDEO_BYTES + 1]) {
      const r = checkVideoFile(mocked(size, "image/png", "scramble.png"));
      expect(r).toMatchObject({ ok: false, reason: "not-video" });
      expect(!r.ok && r.message).toBe('"scramble.png" doesn\'t look like a video file.');
    }
  });

  it("allows an empty type (some systems report none for .mov), the size cap still applies", () => {
    expect(checkVideoFile(mocked(5 * MiB, ""))).toEqual({ ok: true });
    expect(checkVideoFile(mocked(MAX_VIDEO_BYTES + 1, ""))).toMatchObject({ ok: false, reason: "too-large" });
  });

  it("is checked before any object URL is made, and the video itself is never stored", () => {
    const src = readFileSync(join(process.cwd(), "src/views/ReviewView.tsx"), "utf8");
    const onFile = src.slice(src.indexOf("const onFile = useCallback"), src.indexOf("const reviewsSorted"));
    expect(onFile.indexOf("checkVideoFile(file)")).toBeGreaterThan(0);
    expect(onFile.indexOf("checkVideoFile(file)")).toBeLessThan(onFile.indexOf("URL.createObjectURL(file)"));
    // Only metadata goes into the stored review.
    expect(src).toContain("function fileMeta(file: File, durationSec: number): VideoMeta {\n  return { name: file.name, size: file.size, lastModified: file.lastModified, type: file.type, durationSec };");
  });
});
