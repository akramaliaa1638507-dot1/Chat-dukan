import type { NextFunction, Request, Response } from "express";
import { describe, expect, it } from "vitest";
import { createDeletionWaitGuard } from "./wait-guard.js";

const U = "11111111-1111-4111-8111-111111111111";
const pendingRow = {
  id: "22222222-2222-4222-8222-222222222222",
  status: "pending" as const,
  requestedAt: "x",
  dueAt: "y",
};

function run(guard: ReturnType<typeof createDeletionWaitGuard>, path: string): Promise<unknown> {
  const req = {
    path,
    auth: { userId: U, email: "a@example.com", aal: "aal1" },
  } as unknown as Request;
  return new Promise((resolve) => {
    const next: NextFunction = (err?: unknown) => resolve(err ?? "next");
    void guard.middleware(req, {} as Response, next);
  });
}

describe("deletion wait guard", () => {
  it("lets a person without a request through", async () => {
    const g = createDeletionWaitGuard({ current: async () => null });
    expect(await run(g, "/shops/abc/orders")).toBe("next");
  });
  it("refuses everything except /me/delete while a request waits: 403 account_deletion_pending", async () => {
    const g = createDeletionWaitGuard({ current: async () => pendingRow });
    expect(await run(g, "/shops/abc/orders")).toMatchObject({
      status: 403,
      code: "account_deletion_pending",
    });
    expect(await run(g, "/admin/company-ai/me")).toMatchObject({ status: 403 });
    expect(await run(g, "/me/shops")).toMatchObject({ status: 403 });
    expect(await run(g, "/me/delete")).toBe("next");
    expect(await run(g, "/me/delete/cancel")).toBe("next");
  });
  it("does not treat '/me/deleted-things' as open", async () => {
    const g = createDeletionWaitGuard({ current: async () => pendingRow });
    expect(await run(g, "/me/deleted-things")).toMatchObject({ status: 403 });
  });
  it("asks the database once per ten seconds and forgets at once on invalidate", async () => {
    let calls = 0;
    let t = 0;
    let pending = true;
    const g = createDeletionWaitGuard(
      {
        current: async () => {
          calls += 1;
          return pending ? pendingRow : null;
        },
      },
      { ttlMs: 10_000, now: () => t },
    );
    await run(g, "/a");
    await run(g, "/b");
    expect(calls).toBe(1);
    pending = false;
    expect(await run(g, "/c")).toMatchObject({ status: 403 }); // still cached
    g.invalidate(U);
    expect(await run(g, "/d")).toBe("next");
    expect(calls).toBe(2);
    t = 11_000;
    await run(g, "/e");
    expect(calls).toBe(3);
  });
  it("a database failure is passed on, never treated as 'no request'", async () => {
    const g = createDeletionWaitGuard({
      current: async () => {
        throw new Error("db down");
      },
    });
    expect(await run(g, "/a")).toBeInstanceOf(Error);
  });
});
