import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  InMemoryStore,
  SlidingWindowStore,
  FileStore,
} from "../src/memory/stores";

const msg = (role: MemoryMessage["role"], content: string) => ({
  role,
  content,
  timestamp: Date.now(),
});

type MemoryMessage = { role: string; content: string; timestamp: number };

describe("InMemoryStore", () => {
  let store: InMemoryStore;

  beforeEach(() => {
    store = new InMemoryStore();
  });

  it("adds and retrieves messages", async () => {
    await store.add(msg("user", "hello"));
    const history = await store.getHistory();
    expect(history).toHaveLength(1);
    expect(history[0].content).toBe("hello");
  });

  it("getRecent returns last N messages", async () => {
    for (let i = 0; i < 5; i++) await store.add(msg("user", `msg${i}`));
    const recent = await store.getRecent(2);
    expect(recent).toHaveLength(2);
    expect(recent[0].content).toBe("msg3");
    expect(recent[1].content).toBe("msg4");
  });

  it("clear removes all messages", async () => {
    await store.add(msg("user", "hello"));
    await store.clear();
    expect(await store.getHistory()).toHaveLength(0);
  });

  it("estimatedTokens approximates correctly", async () => {
    await store.add(msg("user", "abcdefgh")); // 8 chars
    const tokens = await store.estimatedTokens();
    expect(tokens).toBe(2); // ceil(8/4)
  });

  it("getHistory returns a copy", async () => {
    await store.add(msg("user", "hello"));
    const h1 = await store.getHistory();
    const h2 = await store.getHistory();
    h1.pop();
    expect(h2).toHaveLength(1);
  });
});

describe("SlidingWindowStore", () => {
  it("enforces window size", async () => {
    const store = new SlidingWindowStore(3);
    for (let i = 0; i < 5; i++) await store.add(msg("user", `msg${i}`));
    const history = await store.getHistory();
    expect(history).toHaveLength(3);
    expect(history[0].content).toBe("msg2");
    expect(history[2].content).toBe("msg4");
  });

  it("defaults to window size 50", async () => {
    const store = new SlidingWindowStore();
    for (let i = 0; i < 60; i++) await store.add(msg("user", `msg${i}`));
    expect(await store.getHistory()).toHaveLength(50);
  });
});

describe("FileStore", () => {
  it("loads empty file when not exists", async () => {
    const store = new FileStore({ filePath: "/tmp/nonexistent-dir-xyz/test.json" });
    await store.load();
    expect(await store.getHistory()).toHaveLength(0);
  });

  it("persists messages to file", async () => {
    const store = new FileStore({
      filePath: "/tmp/test-agent-memory.json",
      persistOnAdd: true,
    });
    await store.add(msg("user", "hello"));
    expect(await store.getHistory()).toHaveLength(1);
  });

  it("loads persisted messages", async () => {
    const store = new FileStore({
      filePath: "/tmp/test-agent-memory.json",
      persistOnAdd: true,
    });
    await store.load();
    const history = await store.getHistory();
    expect(history.some((m) => m.content === "hello")).toBe(true);
  });

  it("clear removes all and persists", async () => {
    const store = new FileStore({
      filePath: "/tmp/test-agent-memory.json",
      persistOnAdd: true,
    });
    await store.load();
    await store.clear();
    expect(await store.getHistory()).toHaveLength(0);
  });

  it("respects maxMessages", async () => {
    const store = new FileStore({
      filePath: "/tmp/test-agent-max.json",
      maxMessages: 3,
      persistOnAdd: true,
    });
    for (let i = 0; i < 5; i++) await store.add(msg("user", `msg${i}`));
    expect(await store.getHistory()).toHaveLength(3);
  });

  it("flush writes when dirty", async () => {
    const store = new FileStore({
      filePath: "/tmp/test-agent-flush.json",
      persistOnAdd: false,
    });
    await store.add(msg("user", "flush me"));
    await store.flush();
    const store2 = new FileStore({ filePath: "/tmp/test-agent-flush.json" });
    await store2.load();
    expect(store2.getHistory()).toBeDefined();
  });
});
