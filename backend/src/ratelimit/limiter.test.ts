import { describe, expect, it } from "vitest";
import { RateLimiter } from "./limiter.js";
import type { Policy } from "./limiter.js";
import { MemoryRateLimitStore } from "./store.js";
import type { RateLimitStore } from "./store.js";

const P: Policy = { name: "t", limit: 3, windowMs: 10_000 };

function make(now: { t: number }, store: RateLimitStore = new MemoryRateLimitStore()): RateLimiter {
  return new RateLimiter(store, { now: () => now.t });
}

describe("RateLimiter", () => {
  it("allows up to the limit, then refuses with a wait time", async () => {
    const now = { t: 0 };
    const l = make(now);
    const seen = [];
    for (let i = 0; i < 5; i += 1) seen.push(await l.check(P, "k"));
    expect(seen.map((d) => d.allowed)).toEqual([true, true, true, false, false]);
    expect(seen.map((d) => d.remaining)).toEqual([2, 1, 0, 0, 0]);
    expect(seen[3]!.retryAfterSec).toBe(10);
    now.t = 4_500;
    expect((await l.check(P, "k")).retryAfterSec).toBe(6);
  });

  it("recovers when the window ends", async () => {
    const now = { t: 0 };
    const l = make(now);
    for (let i = 0; i < 4; i += 1) await l.check(P, "k");
    now.t = 10_000;
    const d = await l.check(P, "k");
    expect(d.allowed).toBe(true);
    expect(d.remaining).toBe(2);
  });

  it("counts every key and every policy name on its own", async () => {
    const l = make({ t: 0 });
    for (let i = 0; i < 4; i += 1) await l.check(P, "a");
    expect((await l.check(P, "b")).allowed).toBe(true);
    expect((await l.check({ ...P, name: "other" }, "a")).allowed).toBe(true);
  });

  it("peek does not count", async () => {
    const l = make({ t: 0 });
    for (let i = 0; i < 10; i += 1) await l.peek(P, "k");
    expect((await l.check(P, "k")).remaining).toBe(2);
  });

  const broken: RateLimitStore = {
    hit: () => Promise.reject(new Error("redis down")),
    peek: () => Promise.reject(new Error("redis down")),
  };

  it("lets requests through when the store fails (default) and reports the error", async () => {
    const errors: string[] = [];
    const l = new RateLimiter(broken, { onStoreError: (_e, p) => errors.push(p.name) });
    expect((await l.check(P, "k")).allowed).toBe(true);
    expect((await l.peek(P, "k")).allowed).toBe(true);
    expect(errors).toEqual(["t", "t"]);
  });

  it("refuses when the store fails and the policy is failClosed", async () => {
    const l = new RateLimiter(broken);
    const d = await l.check({ ...P, failClosed: true }, "k");
    expect(d.allowed).toBe(false);
    expect(d.retryAfterSec).toBe(1);
  });
});
