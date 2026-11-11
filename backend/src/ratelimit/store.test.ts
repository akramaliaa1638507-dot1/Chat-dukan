import { describe, expect, it } from "vitest";
import { MemoryRateLimitStore } from "./store.js";

describe("MemoryRateLimitStore", () => {
  it("counts inside a window and starts a new one after it ends", async () => {
    const s = new MemoryRateLimitStore();
    expect((await s.hit("k", 1000, 0)).count).toBe(1);
    expect((await s.hit("k", 1000, 500)).count).toBe(2);
    const r = await s.hit("k", 1000, 999);
    expect(r.count).toBe(3);
    expect(r.resetAt).toBe(1000);
    expect((await s.hit("k", 1000, 1000)).count).toBe(1);
  });

  it("keeps keys apart", async () => {
    const s = new MemoryRateLimitStore();
    await s.hit("a", 1000, 0);
    await s.hit("a", 1000, 0);
    expect((await s.hit("b", 1000, 0)).count).toBe(1);
  });

  it("peek does not count and ignores ended windows", async () => {
    const s = new MemoryRateLimitStore();
    expect(await s.peek("k", 0)).toBeNull();
    await s.hit("k", 1000, 0);
    expect((await s.peek("k", 10))?.count).toBe(1);
    expect((await s.peek("k", 10))?.count).toBe(1);
    expect(await s.peek("k", 1000)).toBeNull();
  });

  it("stays bounded: drops ended windows first, then the oldest keys", async () => {
    const s = new MemoryRateLimitStore(3);
    await s.hit("old1", 100, 0);
    await s.hit("old2", 100, 0);
    await s.hit("live1", 10_000, 0);
    await s.hit("live2", 10_000, 500); // 4 keys: the two ended ones go
    expect(s.size).toBe(2);
    await s.hit("live3", 10_000, 500);
    await s.hit("live4", 10_000, 500); // 4 live keys: the oldest goes
    expect(s.size).toBe(3);
    expect(await s.peek("live1", 500)).toBeNull();
    expect((await s.peek("live4", 500))?.count).toBe(1);
  });
});
