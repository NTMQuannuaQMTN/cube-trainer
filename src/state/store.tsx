import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { buildDemoData } from "../storage/demo";
import {
  emptyData,
  newId,
  type AlgChoice,
  type AppData,
  type Attempt,
  type LearningStatus,
  type PracticeSession,
  type RecognitionAttempt,
  type SessionOrigin,
  type TrainMode,
} from "../storage/model";
import {
  getBrowserStore,
  loadData,
  MODE_KEY,
  resetAll as resetStore,
  saveData,
  type DataSet,
  type LoadStatus,
} from "../storage/storage";

interface StoreValue {
  mode: DataSet;
  data: AppData;
  loadStatus: LoadStatus;
  writable: boolean;
  saveError: string | null;
  update: (fn: (d: AppData) => AppData) => void;
  enterDemo: () => void;
  exitDemo: () => void;
  resetAll: () => void;
  startSession: (origin: SessionOrigin, caseIds: string[], mode: TrainMode) => string;
  recordAttempt: (a: Omit<Attempt, "id" | "sessionId" | "timestamp">, sessionCases: string[]) => Attempt;
  recordRecognition: (a: Omit<RecognitionAttempt, "id" | "sessionId" | "timestamp">, sessionCases: string[]) => RecognitionAttempt;
  setAlgChoice: (caseId: string, choice: Omit<AlgChoice, "updatedAt"> | null) => void;
  addCustomAlg: (caseId: string, alg: string) => void;
  removeCustomAlg: (caseId: string, alg: string) => void;
  setStatus: (caseIds: string[], status: LearningStatus) => void;
}

const StoreContext = createContext<StoreValue | null>(null);

/** Sessions resume only if the last attempt was recent. */
const SESSION_IDLE_MS = 30 * 60 * 1000;

function initialMode(): DataSet {
  const store = getBrowserStore();
  try {
    return store?.getItem(MODE_KEY) === "demo" ? "demo" : "user";
  } catch {
    return "user";
  }
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const browserStore = useMemo(() => getBrowserStore(), []);
  const [mode, setMode] = useState<DataSet>(initialMode);
  const [state, setState] = useState(() => {
    const m = initialMode();
    const res = loadData(browserStore, m);
    if (m === "demo" && res.status.kind === "empty") {
      return { data: buildDemoData(), status: { kind: "ok" } as LoadStatus, writable: true };
    }
    return { data: res.data, status: res.status, writable: res.writable };
  });
  const [saveError, setSaveError] = useState<string | null>(null);
  const dataRef = useRef(state.data);
  dataRef.current = state.data;

  // Persist after every change, unless the stored data must not be overwritten.
  useEffect(() => {
    if (!state.writable) return;
    const res = saveData(browserStore, mode, state.data);
    setSaveError(res.ok ? null : res.error);
  }, [state.data, state.writable, mode, browserStore]);

  const update = useCallback((fn: (d: AppData) => AppData) => {
    setState((s) => ({ ...s, data: fn(s.data) }));
  }, []);

  const switchTo = useCallback(
    (m: DataSet) => {
      try {
        browserStore?.setItem(MODE_KEY, m);
      } catch {
        /* storage unavailable: mode simply isn't remembered */
      }
      const res = loadData(browserStore, m);
      const data = m === "demo" && res.status.kind === "empty" ? buildDemoData() : res.data;
      setMode(m);
      setState({ data, status: res.status.kind === "empty" && m === "demo" ? { kind: "ok" } : res.status, writable: res.writable });
    },
    [browserStore],
  );

  const resetAll = useCallback(() => {
    if (browserStore) resetStore(browserStore);
    setMode("user");
    setState({ data: emptyData(), status: { kind: "empty" }, writable: Boolean(browserStore) });
  }, [browserStore]);

  const startSession = useCallback(
    (origin: SessionOrigin, caseIds: string[], mode: TrainMode) => {
      const session: PracticeSession = { id: newId("session"), startedAt: Date.now(), origin, caseIds, mode };
      update((d) => ({ ...d, sessions: [...d.sessions, session], activeSessionId: session.id }));
      return session.id;
    },
    [update],
  );

  /** The active session if it is recent and in the same mode; otherwise a new one (returned for adding). */
  const sessionFor = useCallback((mode: TrainMode, sessionCases: string[], now: number) => {
    const d = dataRef.current;
    const current = d.sessions.find((s) => s.id === d.activeSessionId) ?? null;
    const lastActivity = current
      ? Math.max(
          current.startedAt,
          ...d.attempts.filter((x) => x.sessionId === current.id).map((x) => x.timestamp),
          ...d.recognition.filter((x) => x.sessionId === current.id).map((x) => x.timestamp),
        )
      : 0;
    if (current && current.mode === mode && now - lastActivity <= SESSION_IDLE_MS) return { sessionId: current.id, created: null };
    const created: PracticeSession = { id: newId("session"), startedAt: now, origin: { kind: "manual" }, caseIds: sessionCases, mode };
    return { sessionId: created.id, created };
  }, []);

  const recordAttempt = useCallback(
    (a: Omit<Attempt, "id" | "sessionId" | "timestamp">, sessionCases: string[]) => {
      const now = Date.now();
      const { sessionId, created } = sessionFor("timed", sessionCases, now);
      const attempt: Attempt = { ...a, id: newId("attempt"), sessionId, timestamp: now };
      update((cur) => ({
        ...cur,
        sessions: created ? [...cur.sessions, created] : cur.sessions,
        activeSessionId: sessionId,
        attempts: [...cur.attempts, attempt],
      }));
      return attempt;
    },
    [update, sessionFor],
  );

  const recordRecognition = useCallback(
    (a: Omit<RecognitionAttempt, "id" | "sessionId" | "timestamp">, sessionCases: string[]) => {
      const now = Date.now();
      const { sessionId, created } = sessionFor("recognition", sessionCases, now);
      const rec: RecognitionAttempt = { ...a, id: newId("recognition"), sessionId, timestamp: now };
      update((cur) => ({
        ...cur,
        sessions: created ? [...cur.sessions, created] : cur.sessions,
        activeSessionId: sessionId,
        recognition: [...cur.recognition, rec],
      }));
      return rec;
    },
    [update, sessionFor],
  );

  const setAlgChoice = useCallback(
    (caseId: string, choice: Omit<AlgChoice, "updatedAt"> | null) =>
      update((d) => {
        const algChoices = { ...d.algChoices };
        if (choice) algChoices[caseId] = { ...choice, updatedAt: Date.now() };
        else delete algChoices[caseId];
        return { ...d, algChoices };
      }),
    [update],
  );

  const addCustomAlg = useCallback(
    (caseId: string, alg: string) =>
      update((d) => {
        const list = d.customAlgs[caseId] ?? [];
        return list.includes(alg) ? d : { ...d, customAlgs: { ...d.customAlgs, [caseId]: [...list, alg] } };
      }),
    [update],
  );

  const removeCustomAlg = useCallback(
    (caseId: string, alg: string) =>
      update((d) => {
        const list = (d.customAlgs[caseId] ?? []).filter((x) => x !== alg);
        const customAlgs = { ...d.customAlgs };
        if (list.length) customAlgs[caseId] = list;
        else delete customAlgs[caseId];
        const algChoices = { ...d.algChoices };
        if (algChoices[caseId]?.alg === alg) delete algChoices[caseId];
        return { ...d, customAlgs, algChoices };
      }),
    [update],
  );

  const setStatus = useCallback(
    (caseIds: string[], status: LearningStatus) =>
      update((d) => {
        const statuses = { ...d.statuses };
        for (const id of caseIds) {
          if (status === "unlearned") delete statuses[id];
          else statuses[id] = status;
        }
        return { ...d, statuses };
      }),
    [update],
  );

  const value: StoreValue = {
    mode,
    data: state.data,
    loadStatus: state.status,
    writable: state.writable,
    saveError,
    update,
    enterDemo: () => switchTo("demo"),
    exitDemo: () => switchTo("user"),
    resetAll,
    startSession,
    recordAttempt,
    recordRecognition,
    setAlgChoice,
    addCustomAlg,
    removeCustomAlg,
    setStatus,
  };
  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore(): StoreValue {
  const v = useContext(StoreContext);
  if (!v) throw new Error("useStore outside StoreProvider");
  return v;
}
