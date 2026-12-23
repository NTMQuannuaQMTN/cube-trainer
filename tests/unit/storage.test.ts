import { describe, expect, it } from "vitest";
import { buildDemoData } from "../../src/storage/demo";
import { emptyData, type AppData } from "../../src/storage/model";
import { DEMO_KEY, loadData, MODE_KEY, resetAll, saveData, USER_KEY, type KeyValueStore } from "../../src/storage/storage";

class MemoryStore implements KeyValueStore {
  map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  key(i: number) {
    return [...this.map.keys()][i] ?? null;
  }
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, v);
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
}

const sample = (): AppData => ({
  ...emptyData(),
  reviews: [
    {
      id: "r1",
      createdAt: 1,
      updatedAt: 2,
      video: { name: "a.mp4", size: 10, lastModified: 3, type: "video/mp4", durationSec: 12.5 },
      markers: { start: 1, cross: 2 },
      skips: { oll: false, pll: false },
      oll: { kind: "case", id: "OLL-27" },
      pll: { kind: "unknown" },
      confirmedAt: null,
      sample: false,
    },
  ],
  sessions: [
    { id: "s1", startedAt: 5, origin: { kind: "manual" }, caseIds: ["PLL-T"], mode: "timed" },
    { id: "s2", startedAt: 7, origin: { kind: "manual" }, caseIds: ["PLL-T", "PLL-Jb"], mode: "recognition" },
  ],
  attempts: [
    {
      id: "a1",
      sessionId: "s1",
      caseId: "PLL-T",
      algorithmId: "R U R' U' R' F R2 U' R' U' R U R' F'",
      alg: "R U R' U' R' F R2 U' R' U' R U R' F'",
      moves: 14,
      setup: "F2 U' F2 D R2 B2 U B2 D' R2",
      durationMs: 2100,
      status: "success",
      timestamp: 6,
    },
  ],
  recognition: [{ id: "q1", sessionId: "s2", caseId: "PLL-Jb", answerId: "PLL-T", correct: false, durationMs: 1800, timestamp: 8 }],
  algChoices: { "PLL-Jb": { alg: "R U2 R' U' R U2 L' U R' U' L", source: "alternative", updatedAt: 9 } },
  customAlgs: { "OLL-27": ["y' R' U2 R U R' U R"] },
  statuses: { "PLL-T": "finished", "OLL-27": "learning" },
  activeReviewId: "r1",
  activeSessionId: "s1",
});

describe("versioned storage", () => {
  it("returns empty data when nothing is stored", () => {
    expect(loadData(new MemoryStore(), "user")).toEqual({ data: emptyData(), status: { kind: "empty" }, writable: true });
  });

  it("round-trips valid data", () => {
    const store = new MemoryStore();
    expect(saveData(store, "user", sample())).toEqual({ ok: true });
    expect(loadData(store, "user")).toEqual({ data: sample(), status: { kind: "ok" }, writable: true });
  });

  it("never stores video content, only metadata", () => {
    const store = new MemoryStore();
    saveData(store, "user", sample());
    const raw = store.getItem(USER_KEY)!;
    expect(raw).not.toMatch(/blob:|data:video|base64/);
    expect(raw.length).toBeLessThan(2000);
  });

  it("backs up unparseable JSON and starts fresh", () => {
    const store = new MemoryStore();
    store.setItem(USER_KEY, "{not json");
    const res = loadData(store, "user", 42);
    expect(res.status).toEqual({ kind: "corrupt", backupKey: `${USER_KEY}:unreadable-42` });
    expect(res.data).toEqual(emptyData());
    expect(store.getItem(`${USER_KEY}:unreadable-42`)).toBe("{not json");
  });

  it("treats a payload without a version as corrupt", () => {
    const store = new MemoryStore();
    store.setItem(USER_KEY, JSON.stringify({ reviews: [] }));
    expect(loadData(store, "user").status.kind).toBe("corrupt");
    store.setItem(USER_KEY, JSON.stringify([1, 2]));
    expect(loadData(store, "user").status.kind).toBe("corrupt");
  });

  it("refuses to overwrite data from a newer version", () => {
    const store = new MemoryStore();
    store.setItem(USER_KEY, JSON.stringify({ version: 99, reviews: [] }));
    const res = loadData(store, "user");
    expect(res.status).toEqual({ kind: "newer-version", version: 99 });
    expect(res.writable).toBe(false);
  });

  it("treats an older version without a migration as unreadable", () => {
    const store = new MemoryStore();
    store.setItem(USER_KEY, JSON.stringify({ version: 0 }));
    expect(loadData(store, "user").status.kind).toBe("corrupt");
  });

  it("drops malformed records but keeps valid ones", () => {
    const store = new MemoryStore();
    const d = sample() as unknown as Record<string, unknown[]>;
    d.reviews!.push({ id: "bad", markers: { start: "x" } });
    const ok = { alg: "R", moves: 1, setup: null, algorithmId: "x", status: "success", timestamp: 1 };
    d.attempts!.push({ ...ok, id: "a2", sessionId: "missing-session", caseId: "PLL-T", durationMs: 1 });
    d.attempts!.push({ ...ok, id: "a3", sessionId: "s1", caseId: "PLL-T", durationMs: -5 });
    d.attempts!.push({ ...ok, id: "a4", sessionId: "s1", caseId: "PLL-Q", durationMs: 5 }); // unknown case
    d.sessions!.push("nonsense");
    const maps = d as unknown as Record<string, Record<string, unknown>>;
    maps.statuses!["OLL-99"] = "learning"; // unknown case
    maps.statuses!["PLL-H"] = "mastered"; // unknown status
    maps.algChoices!["PLL-H"] = { alg: "M2 U M2 U2 M2 U M2", source: "magic", updatedAt: 1 };
    store.setItem(USER_KEY, JSON.stringify(d));
    const res = loadData(store, "user");
    expect(res.status).toEqual({ kind: "repaired", dropped: 8 });
    expect(res.data.statuses).toEqual(sample().statuses);
    expect(res.data.algChoices).toEqual(sample().algChoices);
    expect(res.data.reviews.map((r) => r.id)).toEqual(["r1"]);
    expect(res.data.attempts.map((a) => a.id)).toEqual(["a1"]);
  });

  it("keeps colour-neutral orientation on records and drops impossible ones", () => {
    const store = new MemoryStore();
    const d = sample() as unknown as Record<string, Record<string, unknown>[]>;
    const base = d.recognition![0]!;
    d.recognition!.push({ ...base, id: "q2", top: "white", front: "red" });
    d.recognition!.push({ ...base, id: "q3", top: "yellow", front: "white" }); // impossible
    d.recognition!.push({ ...base, id: "q4", top: "pink", front: "green" }); // unknown colour
    d.attempts!.push({ ...d.attempts![0]!, id: "a9", top: "blue", front: "orange" });
    store.setItem(USER_KEY, JSON.stringify(d));
    const res = loadData(store, "user");
    expect(res.status).toEqual({ kind: "repaired", dropped: 2 });
    expect(res.data.recognition.map((r) => [r.id, r.top, r.front])).toEqual([
      ["q1", undefined, undefined],
      ["q2", "white", "red"],
    ]);
    expect(res.data.attempts.find((a) => a.id === "a9")).toMatchObject({ top: "blue", front: "orange" });
  });

  it("keeps a typed scramble and drops only an unreadable one", () => {
    const store = new MemoryStore();
    const d = sample() as unknown as Record<string, Record<string, unknown>[]>;
    const base = d.reviews![0]!;
    d.reviews!.push({ ...base, id: "r2", scramble: "R U2 F' L D2" });
    d.reviews!.push({ ...base, id: "r3", scramble: "r u2 x" }); // not face turns
    d.reviews!.push({ ...base, id: "r4", scramble: "R  U2'" }); // not in stored (normal) form
    d.reviews!.push({ ...base, id: "r5", scramble: 42 });
    store.setItem(USER_KEY, JSON.stringify(d));
    const res = loadData(store, "user");
    expect(res.status.kind).toBe("ok");
    expect(res.data.reviews.map((r) => [r.id, r.scramble])).toEqual([
      ["r1", undefined],
      ["r2", "R U2 F' L D2"],
      ["r3", undefined],
      ["r4", undefined],
      ["r5", undefined],
    ]);
  });

  it("keeps a typed solution as written, even an unfinished one, and keeps the review when it's unusable", () => {
    const store = new MemoryStore();
    const d = sample() as unknown as Record<string, Record<string, unknown>[]>;
    const base = d.reviews![0]!;
    d.reviews!.push({ ...base, id: "r2", solution: "x2 // inspection\nF R' D2 L D' // cross" });
    d.reviews!.push({ ...base, id: "r3", solution: "R U R' Q" }); // a draft that doesn't parse yet
    d.reviews!.push({ ...base, id: "r4", solution: "R ".repeat(4000) }); // too long
    d.reviews!.push({ ...base, id: "r5", solution: 7 });
    store.setItem(USER_KEY, JSON.stringify(d));
    const res = loadData(store, "user");
    expect(res.status.kind).toBe("ok");
    expect(res.data.reviews.map((r) => [r.id, r.solution])).toEqual([
      ["r1", undefined],
      ["r2", "x2 // inspection\nF R' D2 L D' // cross"],
      ["r3", "R U R' Q"],
      ["r4", undefined],
      ["r5", undefined],
    ]);
  });

  it("keeps suggested-mark flags only for marks that exist", () => {
    const store = new MemoryStore();
    const d = sample() as unknown as Record<string, Record<string, unknown>[]>;
    const base = d.reviews![0]!;
    d.reviews!.push({ ...base, id: "r2", markers: { start: 1, cross: 2 }, autoMarks: ["cross", "oll", "bogus"] });
    d.reviews!.push({ ...base, id: "r3", markers: { start: 1 }, autoMarks: "cross" });
    store.setItem(USER_KEY, JSON.stringify(d));
    const res = loadData(store, "user");
    expect(res.data.reviews.map((r) => [r.id, r.autoMarks])).toEqual([
      ["r1", undefined],
      ["r2", ["cross"]],
      ["r3", undefined],
    ]);
  });

  it("rejects unknown marker names and case labels", () => {
    const store = new MemoryStore();
    const d = sample();
    (d.reviews[0]!.markers as Record<string, number>).bogus = 3;
    store.setItem(USER_KEY, JSON.stringify(d));
    expect(loadData(store, "user").data.reviews).toEqual([]);
    const d2 = sample();
    (d2.reviews[0] as unknown as { pll: unknown }).pll = { kind: "case", id: "PLL-Q" };
    store.setItem(USER_KEY, JSON.stringify(d2));
    expect(loadData(store, "user").data.reviews).toEqual([]);
    const d3 = sample();
    (d3.reviews[0] as unknown as { oll: unknown }).oll = { kind: "case", id: "PLL-T" }; // a PLL id in the OLL slot
    store.setItem(USER_KEY, JSON.stringify(d3));
    expect(loadData(store, "user").data.reviews).toEqual([]);
  });

  it("migrates v1 data (six-case PLL trainer) and keeps a backup of the original", () => {
    const store = new MemoryStore();
    const v1 = {
      version: 1,
      reviews: [
        {
          id: "r1", createdAt: 1, updatedAt: 2, video: null, markers: { start: 1, cross: 2 },
          skips: { oll: false, pll: false }, pll: { kind: "case", name: "Jb" }, confirmedAt: null, sample: false,
        },
      ],
      sessions: [{ id: "s1", startedAt: 5, origin: { kind: "manual" }, caseIds: ["T", "Jb"] }],
      attempts: [
        { id: "a1", sessionId: "s1", caseId: "Jb", algorithmId: "pll-jb-1", durationMs: 2500, status: "success", timestamp: 6 },
        { id: "a2", sessionId: "s1", caseId: "T", algorithmId: "pll-t-1", durationMs: 2100, status: "mistake", timestamp: 7 },
      ],
      activeReviewId: "r1",
      activeSessionId: "s1",
    };
    const raw = JSON.stringify(v1);
    store.setItem(USER_KEY, raw);
    const res = loadData(store, "user", 77);
    expect(res.status).toEqual({ kind: "migrated", from: 1 });
    expect(store.getItem(`${USER_KEY}:v1-backup-77`)).toBe(raw);
    expect(res.data.version).toBe(2);
    expect(res.data.reviews[0]!.pll).toEqual({ kind: "case", id: "PLL-Jb" });
    expect(res.data.reviews[0]!.oll).toEqual({ kind: "unknown" });
    expect(res.data.sessions[0]).toMatchObject({ caseIds: ["PLL-T", "PLL-Jb"], mode: "timed" });
    const jb = res.data.attempts.find((a) => a.id === "a1")!;
    // The v1 Jb ended with an extra U'; it groups with today's Jb (AUFs don't change the algorithm).
    expect(jb).toMatchObject({ caseId: "PLL-Jb", alg: "R U R' F' R U R' U' R' F R2 U' R' U'", moves: 14, setup: null });
    expect(jb.algorithmId).toBe("R U R' F' R U R' U' R' F R2 U' R'");
    expect(res.data.attempts.find((a) => a.id === "a2")).toMatchObject({ caseId: "PLL-T", moves: 14 });
    expect(res.data.activeSessionId).toBe("s1");
    // Saved again, it loads as current-version data.
    saveData(store, "user", res.data);
    expect(loadData(store, "user").status).toEqual({ kind: "ok" });
  });

  it("clears dangling active ids", () => {
    const store = new MemoryStore();
    store.setItem(USER_KEY, JSON.stringify({ ...sample(), activeReviewId: "gone", activeSessionId: "gone" }));
    const { data } = loadData(store, "user");
    expect(data.activeReviewId).toBeNull();
    expect(data.activeSessionId).toBeNull();
  });

  it("reports unavailable storage without throwing", () => {
    expect(loadData(null, "user").status.kind).toBe("unavailable");
    const throwing: KeyValueStore = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("quota");
      },
      removeItem: () => {},
    };
    expect(loadData(throwing, "user").status.kind).toBe("unavailable");
    expect(saveData(throwing, "user", emptyData())).toEqual({ ok: false, error: "quota" });
  });
});

describe("demo data separation", () => {
  it("demo records are flagged samples with no video attached", () => {
    const demo = buildDemoData(1_800_000_000_000);
    expect(demo.reviews.length).toBeGreaterThan(0);
    expect(demo.reviews.every((r) => r.sample && r.video === null)).toBe(true);
    expect(demo.attempts.every((a) => demo.sessions.some((s) => s.id === a.sessionId))).toBe(true);
  });

  it("saving demo data never touches user records", () => {
    const store = new MemoryStore();
    saveData(store, "user", sample());
    const before = store.getItem(USER_KEY);
    saveData(store, "demo", buildDemoData());
    expect(store.getItem(USER_KEY)).toBe(before);
    expect(loadData(store, "user").data).toEqual(sample());
    expect(loadData(store, "demo").data.reviews.every((r) => r.sample)).toBe(true);
    expect(store.getItem(DEMO_KEY)).not.toBeNull();
  });

  it("demo data round-trips through validation", () => {
    const store = new MemoryStore();
    saveData(store, "demo", buildDemoData(1_800_000_000_000));
    expect(loadData(store, "demo").status.kind).toBe("ok");
  });

  it("reset removes every key owned by the prototype and nothing else", () => {
    const store = new MemoryStore();
    saveData(store, "user", sample());
    saveData(store, "demo", buildDemoData());
    store.setItem(MODE_KEY, "demo");
    store.setItem(`${USER_KEY}:unreadable-1`, "x");
    store.setItem("someOtherApp", "keep");
    resetAll(store);
    expect([...store.map.keys()]).toEqual(["someOtherApp"]);
  });
});
