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
      pll: { kind: "unknown" },
      confirmedAt: null,
      sample: false,
    },
  ],
  sessions: [{ id: "s1", startedAt: 5, origin: { kind: "manual" }, caseIds: ["T"] }],
  attempts: [{ id: "a1", sessionId: "s1", caseId: "T", algorithmId: "pll-t-1", durationMs: 2100, status: "success", timestamp: 6 }],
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
    d.attempts!.push({ id: "a2", sessionId: "missing-session", caseId: "T", algorithmId: "x", durationMs: 1, status: "success", timestamp: 1 });
    d.attempts!.push({ id: "a3", sessionId: "s1", caseId: "T", algorithmId: "x", durationMs: -5, status: "success", timestamp: 1 });
    d.sessions!.push("nonsense");
    store.setItem(USER_KEY, JSON.stringify(d));
    const res = loadData(store, "user");
    expect(res.status).toEqual({ kind: "repaired", dropped: 4 });
    expect(res.data.reviews.map((r) => r.id)).toEqual(["r1"]);
    expect(res.data.attempts.map((a) => a.id)).toEqual(["a1"]);
  });

  it("rejects unknown marker names and PLL labels", () => {
    const store = new MemoryStore();
    const d = sample();
    (d.reviews[0]!.markers as Record<string, number>).bogus = 3;
    store.setItem(USER_KEY, JSON.stringify(d));
    expect(loadData(store, "user").data.reviews).toEqual([]);
    const d2 = sample();
    (d2.reviews[0] as unknown as { pll: unknown }).pll = { kind: "case", name: "Q" };
    store.setItem(USER_KEY, JSON.stringify(d2));
    expect(loadData(store, "user").data.reviews).toEqual([]);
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
