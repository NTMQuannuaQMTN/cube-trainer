import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { VideoMeta } from "../review/markers";

/**
 * The currently attached local video. The file never leaves the device: it is
 * played through an object URL, which is revoked when replaced, detached, or
 * when the page is hidden for good. Nothing about the file except metadata is
 * persisted.
 */
export interface AttachedVideo {
  reviewId: string;
  url: string;
  meta: VideoMeta;
}

interface VideoCtx {
  attached: AttachedVideo | null;
  attach: (v: AttachedVideo) => void;
  detach: () => void;
}

const Ctx = createContext<VideoCtx | null>(null);

export function VideoProvider({ children }: { children: ReactNode }) {
  const [attached, setAttached] = useState<AttachedVideo | null>(null);
  const current = useRef<AttachedVideo | null>(null);

  const attach = useCallback((v: AttachedVideo) => {
    if (current.current && current.current.url !== v.url) URL.revokeObjectURL(current.current.url);
    current.current = v;
    setAttached(v);
  }, []);

  const detach = useCallback(() => {
    if (current.current) URL.revokeObjectURL(current.current.url);
    current.current = null;
    setAttached(null);
  }, []);

  useEffect(() => {
    const onPageHide = (e: PageTransitionEvent) => {
      if (!e.persisted && current.current) URL.revokeObjectURL(current.current.url);
    };
    window.addEventListener("pagehide", onPageHide);
    return () => window.removeEventListener("pagehide", onPageHide);
  }, []);

  return <Ctx.Provider value={{ attached, attach, detach }}>{children}</Ctx.Provider>;
}

export function useAttachedVideo(): VideoCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAttachedVideo outside VideoProvider");
  return v;
}

/** Read a local video's duration without attaching it to the visible player. */
export function probeVideoDuration(url: string, timeoutMs = 15000): Promise<number> {
  return new Promise((resolve, reject) => {
    const v = document.createElement("video");
    v.preload = "metadata";
    v.muted = true;
    const done = (fn: () => void) => {
      clearTimeout(timer);
      v.removeAttribute("src");
      v.load();
      fn();
    };
    const timer = setTimeout(() => done(() => reject(new Error("Timed out reading the video's metadata."))), timeoutMs);
    v.onloadedmetadata = () => {
      const d = v.duration;
      if (Number.isFinite(d) && d > 0) done(() => resolve(d));
      else done(() => reject(new Error("This video doesn't report a usable duration.")));
    };
    v.onerror = () => done(() => reject(new Error("This browser can't play this video file.")));
    v.src = url;
  });
}
