import { useEffect, useState } from "react";

export type View = "review" | "next" | "train" | "algs" | "stats" | "history";
export const VIEWS: readonly View[] = ["review", "next", "train", "algs", "stats", "history"];

export interface Route {
  view: View;
  params: URLSearchParams;
}

export function parseHash(hash: string): Route {
  const raw = hash.replace(/^#\/?/, "");
  const [path = "", query = ""] = raw.split("?");
  const view = (VIEWS as readonly string[]).includes(path) ? (path as View) : "review";
  return { view, params: new URLSearchParams(query) };
}

export function hrefFor(view: View, params?: Record<string, string | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params ?? {})) if (v !== undefined) q.set(k, v);
  const qs = q.toString();
  return `#/${view}${qs ? `?${qs}` : ""}`;
}

export function navigate(view: View, params?: Record<string, string | undefined>, replace = false) {
  const href = hrefFor(view, params);
  if (replace) history.replaceState(null, "", href);
  else history.pushState(null, "", href);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseHash(location.hash));
  useEffect(() => {
    const on = () => setRoute(parseHash(location.hash));
    window.addEventListener("hashchange", on);
    window.addEventListener("popstate", on);
    return () => {
      window.removeEventListener("hashchange", on);
      window.removeEventListener("popstate", on);
    };
  }, []);
  return route;
}
