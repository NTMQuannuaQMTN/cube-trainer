import { useEffect, useRef } from "react";
import { APP_NAME } from "./config/brand";
import { hrefFor, useRoute, type View } from "./state/router";
import { StoreProvider, useStore } from "./state/store";
import { VideoProvider } from "./state/video";
import { Notice } from "./ui/common";
import { HistoryView } from "./views/HistoryView";
import { NextStepView } from "./views/NextStepView";
import { ReviewView } from "./views/ReviewView";
import { TrainerView } from "./views/TrainerView";
import { AlgorithmsView } from "./views/AlgorithmsView";
import { StatsView } from "./views/StatsView";

/** Top-level areas. They're independent — open any of them directly; none is a "step". */
const NAV: { view: View; label: string }[] = [
  { view: "train", label: "Trainer" },
  { view: "algs", label: "Algorithms" },
  { view: "stats", label: "Stats" },
  { view: "review", label: "Review a solve" },
  { view: "next", label: "Next step" },
  { view: "history", label: "History" },
];

function Logo() {
  return (
    <svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
      <rect x="1" y="1" width="26" height="26" rx="6" fill="#e0282e" />
      {[0, 1, 2].map((r) =>
        [0, 1, 2].map((c) => <rect key={`${r}${c}`} x={5 + c * 6.3} y={5 + r * 6.3} width="5" height="5" rx="1.2" fill={r === 1 && c === 1 ? "#fff" : "rgba(255,255,255,.55)"} />),
      )}
    </svg>
  );
}

function StorageNotices() {
  const { loadStatus, saveError } = useStore();
  return (
    <>
      {loadStatus.kind === "corrupt" && (
        <Notice tone="warning" title="Saved data couldn't be read" role="alert">
          Starting with empty records. {loadStatus.backupKey ? `The unreadable data was kept in browser storage under “${loadStatus.backupKey}”.` : ""}
        </Notice>
      )}
      {loadStatus.kind === "newer-version" && (
        <Notice tone="warning" title="Data from a newer version" role="alert">
          Your saved data was written by a newer version (v{loadStatus.version}). This page won't overwrite it, so changes here won't be saved. Use History → Reset local data to start over.
        </Notice>
      )}
      {loadStatus.kind === "migrated" && (
        <Notice tone="info" title="Records upgraded">
          Your saved records were upgraded to the new format (all OLL and PLL cases). A copy of the old data was kept in browser storage.
        </Notice>
      )}
      {loadStatus.kind === "repaired" && (
        <Notice tone="info" title="Some saved records were skipped">
          {loadStatus.dropped} record(s) were unreadable and have been left out.
        </Notice>
      )}
      {loadStatus.kind === "unavailable" && (
        <Notice tone="warning" title="Browser storage unavailable" role="alert">
          Nothing will be saved after you close this page.
        </Notice>
      )}
      {saveError && (
        <Notice tone="mistake" title="Couldn't save" role="alert">
          {saveError}
        </Notice>
      )}
    </>
  );
}

function Shell() {
  const route = useRoute();
  const { mode, exitDemo } = useStore();
  const mainRef = useRef<HTMLElement>(null);
  // A "page" is the view plus the sub-page params (case detail, chooser vs training).
  const page = `${route.view}|${route.params.get("case") ?? ""}|${route.params.get("go") ?? ""}`;
  const prevPage = useRef(page);

  useEffect(() => {
    if (prevPage.current !== page) {
      prevPage.current = page;
      mainRef.current?.focus({ preventScroll: true });
      window.scrollTo({ top: 0 });
    }
    const label = NAV.find((n) => n.view === route.view)?.label ?? "";
    document.title = `${label} · ${APP_NAME}`;
  }, [route.view, page]);

  return (
    <div className="app">
      <a href="#main" className="skip-link" onClick={(e) => { e.preventDefault(); mainRef.current?.focus(); }}>
        Skip to content
      </a>
      <header className="topbar">
        <div className="brand">
          <Logo />
          <span className="brand-name">{APP_NAME}</span>
          <span className="brand-tag">prototype</span>
        </div>
        <nav aria-label="Main">
          <ol className="nav">
            {NAV.map((n) => (
              <li key={n.view}>
                <a href={hrefFor(n.view)} aria-current={route.view === n.view ? "page" : undefined} className="nav-link">
                  {n.label}
                </a>
              </li>
            ))}
          </ol>
        </nav>
      </header>
      {mode === "demo" && (
        <div className="demo-banner" role="status">
          <strong>Demo data</strong> — sample records only, with no video footage. Your own records are untouched.
          <button type="button" className="btn btn-sm btn-secondary" onClick={exitDemo}>
            Exit demo
          </button>
        </div>
      )}
      <main id="main" ref={mainRef} tabIndex={-1}>
        <StorageNotices />
        {route.view === "review" && <ReviewView params={route.params} active />}
        {route.view === "next" && <NextStepView />}
        {route.view === "train" && <TrainerView params={route.params} active />}
        {route.view === "algs" && <AlgorithmsView params={route.params} />}
        {route.view === "stats" && <StatsView params={route.params} />}
        {route.view === "history" && <HistoryView />}
      </main>
      <footer className="footer">
        <span>Runs entirely in this browser · videos never leave your device · no accounts</span>
        <details>
          <summary>Credits</summary>
          <p>
            Case diagrams are drawn by this app from its own cube model. OLL and PLL algorithms are widely published community algorithms; each one is checked by
            automated tests, including against <a href="https://github.com/cubing/cubing.js" rel="noreferrer">cubing.js</a> (MPL-2.0 OR GPL-3.0-or-later), and case
            numbering is cross-checked against the CubeSkills OLL/PLL sheets by Feliks Zemdegs and Andy Klise. Practice setups are generated in your browser by the
            min2phase solver by Chen Shuang (MIT), which ships inside cubing.js. Built with React (MIT) and Vite (MIT).
          </p>
        </details>
      </footer>
    </div>
  );
}

export default function App() {
  return (
    <StoreProvider>
      <VideoProvider>
        <Shell />
      </VideoProvider>
    </StoreProvider>
  );
}
