import type { Logger } from "pino";
import { describe, expect, it, vi } from "vitest";
import type { Queryable, TxRunner } from "../../db/pool.js";
import { runAccountErase } from "./erase.js";
import type { AccountEraseRepo, EraseCounts } from "./erase.js";
import type { AuthAdmin } from "./auth-admin.js";

// Phase 161: the erase task with a fake repo. The database rules are tested in SQL (supabase/tests/account_erase.sql); here the order of the steps,
// one failing request not stopping the others, and that the log holds no person id.
const R1 = "11111111-1111-4111-8111-111111111111";
const R2 = "22222222-2222-4222-8222-222222222222";
const U1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const U2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const zero: EraseCounts = {
  membershipsRemoved: 0,
  membershipsKept: 0,
  shopsClosed: 0,
  threadsDeleted: 0,
  requestKeysDeleted: 0,
};
const tx = {
  inJobTx: (_shop: string | null, fn: (q: Queryable) => Promise<unknown>) => fn({} as Queryable),
} as unknown as TxRunner;
const live = (): AbortSignal => new AbortController().signal;
const mkLogger = () => ({ error: vi.fn(), warn: vi.fn() });

function adminWith(steps: string[], failFor?: string): AuthAdmin {
  return {
    deleteUser: async (u) => {
      steps.push(`delete ${u}`);
      if (u === failFor) throw new Error("boom");
    },
  };
}

function repoWith(opts: { failErase?: string; failComplete?: string; closed?: number } = {}): {
  repo: AccountEraseRepo;
  steps: string[];
} {
  const steps: string[] = [];
  return {
    steps,
    repo: {
      due: async (_q, limit) => {
        steps.push(`due ${limit}`);
        return [
          { requestId: R1, userId: U1 },
          { requestId: R2, userId: U2 },
        ];
      },
      erase: async (_q, id) => {
        steps.push(`erase ${id}`);
        if (id === opts.failErase) throw new Error("boom");
        return { ...zero, shopsClosed: opts.closed ?? 0 };
      },
      complete: async (_q, id) => {
        steps.push(`complete ${id}`);
        if (id === opts.failComplete) throw new Error("boom");
        return true;
      },
    },
  };
}

describe("account erase task", () => {
  it("erases each due request and only then marks it done, one after the other", async () => {
    const { repo, steps } = repoWith();
    const l = mkLogger();
    const out = await runAccountErase(
      { tx, repo, authAdmin: adminWith(steps) },
      { signal: live(), logger: l as unknown as Logger },
    );
    expect(steps).toEqual([
      "due 20",
      `erase ${R1}`,
      `delete ${U1}`,
      `complete ${R1}`,
      `erase ${R2}`,
      `delete ${U2}`,
      `complete ${R2}`,
    ]);
    expect(out).toEqual({
      due: 2,
      erased: 2,
      completed: 2,
      failed: 0,
      shopsClosed: 0,
      waitingForAuth: 0,
    });
  });
  it("a failing request is counted and the others go on; a failed erase is not marked done", async () => {
    const { repo, steps } = repoWith({ failErase: R1 });
    const l = mkLogger();
    const out = await runAccountErase(
      { tx, repo, authAdmin: adminWith(steps) },
      { signal: live(), logger: l as unknown as Logger },
    );
    expect(steps).not.toContain(`complete ${R1}`);
    expect(steps).toContain(`complete ${R2}`);
    expect(out).toMatchObject({ erased: 1, completed: 1, failed: 1 });
  });
  it("a failed done mark is counted as failed and the request stays waiting for the next run", async () => {
    const { repo, steps } = repoWith({ failComplete: R2 });
    const out = await runAccountErase(
      { tx, repo, authAdmin: adminWith(steps) },
      { signal: live(), logger: mkLogger() as unknown as Logger },
    );
    expect(out).toMatchObject({ due: 2, erased: 2, completed: 1, failed: 1 });
  });
  it("the log holds the request id and no person id", async () => {
    const { repo, steps } = repoWith({ failErase: R1 });
    const l = mkLogger();
    await runAccountErase(
      { tx, repo, authAdmin: adminWith(steps) },
      { signal: live(), logger: l as unknown as Logger },
    );
    const logged = JSON.stringify(l.error.mock.calls);
    expect(logged).toContain(R1);
    expect(logged).not.toContain(U1);
    expect(logged).not.toContain(U2);
  });
  it("closed shops are counted and warned about", async () => {
    const { repo, steps } = repoWith({ closed: 1 });
    const l = mkLogger();
    const out = await runAccountErase(
      { tx, repo, authAdmin: adminWith(steps) },
      { signal: live(), logger: l as unknown as Logger },
    );
    expect(out.shopsClosed).toBe(2);
    expect(l.warn).toHaveBeenCalledOnce();
  });
  it("an aborted run stops before the next request", async () => {
    const { repo, steps } = repoWith();
    const c = new AbortController();
    c.abort();
    const out = await runAccountErase(
      { tx, repo, authAdmin: adminWith(steps) },
      { signal: c.signal, logger: mkLogger() as unknown as Logger },
    );
    expect(steps).toEqual(["due 20"]);
    expect(out).toMatchObject({ due: 2, erased: 0 });
  });
  it("the sign-in is deleted after the erase and before the done mark", async () => {
    const { repo, steps } = repoWith();
    await runAccountErase(
      { tx, repo, authAdmin: adminWith(steps) },
      { signal: live(), logger: mkLogger() as unknown as Logger },
    );
    const i = (x: string) => steps.indexOf(x);
    expect(i(`erase ${R1}`)).toBeLessThan(i(`delete ${U1}`));
    expect(i(`delete ${U1}`)).toBeLessThan(i(`complete ${R1}`));
  });
  it("a failed sign-in delete leaves the request waiting (no done mark) and the others go on", async () => {
    const { repo, steps } = repoWith();
    const out = await runAccountErase(
      { tx, repo, authAdmin: adminWith(steps, U1) },
      { signal: live(), logger: mkLogger() as unknown as Logger },
    );
    expect(steps).not.toContain(`complete ${R1}`);
    expect(steps).toContain(`complete ${R2}`);
    expect(out).toMatchObject({ erased: 2, completed: 1, failed: 1 });
  });
  it("with no service key the accounts are erased but never marked done, and a warning is logged", async () => {
    const { repo, steps } = repoWith();
    const l = mkLogger();
    const out = await runAccountErase(
      { tx, repo, authAdmin: null },
      { signal: live(), logger: l as unknown as Logger },
    );
    expect(steps.filter((x) => x.startsWith("complete"))).toEqual([]);
    expect(out).toMatchObject({ erased: 2, completed: 0, failed: 0, waitingForAuth: 2 });
    expect(l.warn).toHaveBeenCalledOnce();
  });
});
