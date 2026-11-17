import { describe, expect, it } from "vitest";
import { HttpError } from "../problem.js";
import { RateLimiter } from "./limiter.js";
import { limitAuthFailures, limitBy } from "./middleware.js";
import { MemoryRateLimitStore } from "./store.js";

const P = { name: "t", limit: 2, windowMs: 60_000 };

function fakeRes() {
  const headers: Record<string, string> = {};
  const listeners: Record<string, (() => void)[]> = {};
  return {
    locals: {} as Record<string, unknown>,
    headers,
    setHeader(k: string, v: string) {
      headers[k] = v;
    },
    getHeader: (k: string) => headers[k],
    on(ev: string, fn: () => void) {
      (listeners[ev] ??= []).push(fn);
    },
    emit(ev: string) {
      for (const fn of listeners[ev] ?? []) fn();
    },
  };
}

async function run(
  handler: (req: never, res: never, next: (e?: unknown) => void) => unknown,
  req: unknown,
  res: unknown,
) {
  return new Promise<unknown>((resolve) => {
    void handler(req as never, res as never, (e) => resolve(e));
  });
}

describe("limitBy", () => {
  it("sets RateLimit headers, then answers 429 with Retry-After", async () => {
    const limiter = new RateLimiter(new MemoryRateLimitStore(), { now: () => 0 });
    const h = limitBy(
      limiter,
      P,
      () => "k",
      () => 0,
    );
    const r1 = fakeRes();
    expect(await run(h, {}, r1)).toBeUndefined();
    expect(r1.headers["RateLimit-Limit"]).toBe("2");
    expect(r1.headers["RateLimit-Remaining"]).toBe("1");
    expect(r1.headers["RateLimit-Reset"]).toBe("60");
    await run(h, {}, fakeRes());
    const err = (await run(h, {}, fakeRes())) as HttpError;
    expect(err).toBeInstanceOf(HttpError);
    expect(err.status).toBe(429);
    expect(err.code).toBe("rate_limited");
    expect(err.headers["Retry-After"]).toBe("60");
    expect(err.headers["RateLimit-Remaining"]).toBe("0");
  });

  it("skips when there is no key (limit does not apply yet)", async () => {
    const limiter = new RateLimiter(new MemoryRateLimitStore());
    const h = limitBy(limiter, P, () => null);
    for (let i = 0; i < 10; i += 1) expect(await run(h, {}, fakeRes())).toBeUndefined();
  });

  it("two limits on one request: the headers show the one with less left", async () => {
    const limiter = new RateLimiter(new MemoryRateLimitStore(), { now: () => 0 });
    const wide = limitBy(
      limiter,
      { name: "wide", limit: 100, windowMs: 60_000 },
      () => "k",
      () => 0,
    );
    const narrow = limitBy(
      limiter,
      { name: "narrow", limit: 5, windowMs: 60_000 },
      () => "k",
      () => 0,
    );
    const res = fakeRes();
    await run(wide, {}, res);
    await run(narrow, {}, res);
    expect(res.headers["RateLimit-Limit"]).toBe("5");
    await run(wide, {}, res);
    expect(res.headers["RateLimit-Limit"]).toBe("5");
  });
});

describe("limitAuthFailures", () => {
  const policy = { name: "af", limit: 2, windowMs: 60_000 };
  const req = { ip: "203.0.113.9" };

  async function request(h: ReturnType<typeof limitAuthFailures>, authFailed: boolean) {
    const res = fakeRes();
    const err = await run(h, req, res);
    if (err === undefined) {
      if (authFailed) res.locals["authFailed"] = true;
      res.emit("finish");
      await new Promise((r) => setTimeout(r, 0));
    }
    return err;
  }

  it("refuses a client after too many refused tokens", async () => {
    const h = limitAuthFailures(new RateLimiter(new MemoryRateLimitStore()), policy);
    expect(await request(h, true)).toBeUndefined();
    expect(await request(h, true)).toBeUndefined();
    expect(await request(h, true)).toBeUndefined(); // third failure is counted now (count 3 > limit 2)
    const blocked = (await request(h, false)) as HttpError;
    expect(blocked.status).toBe(429);
  });

  it("does not count requests that were not token failures", async () => {
    const h = limitAuthFailures(new RateLimiter(new MemoryRateLimitStore()), policy);
    for (let i = 0; i < 20; i += 1) expect(await request(h, false)).toBeUndefined();
  });

  it("another client is not affected", async () => {
    const h = limitAuthFailures(new RateLimiter(new MemoryRateLimitStore()), policy);
    for (let i = 0; i < 4; i += 1) await request(h, true);
    const other = fakeRes();
    expect(await run(h, { ip: "198.51.100.1" }, other)).toBeUndefined();
  });
});
