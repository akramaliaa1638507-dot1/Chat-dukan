import { describe, expect, it } from "vitest";
import { createTxRunner } from "./pool.js";

// The transaction runner is the ONE place where the tenant is set for the backend (docs/02 section 1 rule 3).
// These tests use a recording stand-in for the connection pool and check what is sent to the database.
interface Call {
  text: string;
  values?: unknown[];
}

function fakePool(opts: { failOn?: string; failRollback?: boolean } = {}) {
  const calls: Call[] = [];
  const released: (boolean | undefined)[] = [];
  const client = {
    query: (text: string, values?: unknown[]) => {
      calls.push({ text, ...(values ? { values } : {}) });
      if (opts.failOn && text.includes(opts.failOn)) return Promise.reject(new Error("boom"));
      if (opts.failRollback && text === "rollback")
        return Promise.reject(new Error("connection lost"));
      return Promise.resolve({ rows: [], rowCount: 0 });
    },
    release: (broken?: boolean) => released.push(broken),
  };
  const pool = { connect: () => Promise.resolve(client) };
  return { pool: pool as never, calls, released };
}

const USER = "11111111-1111-4111-8111-111111111111";
const SHOP = "22222222-2222-4222-8222-222222222222";

describe("createTxRunner", () => {
  it("inShopTx: begin, set both settings as transaction-local parameters, run, commit", async () => {
    const f = fakePool();
    await createTxRunner(f.pool).inShopTx(USER, SHOP, async (q) => {
      await q.query("select 1");
    });
    expect(f.calls.map((c) => c.text)).toEqual([
      "begin",
      expect.stringContaining("set_config"),
      "select 1",
      "commit",
    ]);
    const set = f.calls[1]!;
    expect(set.text).toContain("set_config('app.user_id', $1, true)");
    expect(set.text).toContain("set_config('app.shop_id', $2, true)");
    expect(set.text).toContain("set_config('app.actor_type', $3, true)");
    expect(set.values).toEqual([USER, SHOP, "user"]);
  });

  it("inUserTx sets an EMPTY shop (fail closed for tenant tables)", async () => {
    const f = fakePool();
    await createTxRunner(f.pool).inUserTx(USER, () => Promise.resolve());
    expect(f.calls[1]!.values).toEqual([USER, "", "user"]);
  });

  it("inJobTx sets an empty user, and the shop only when the job has one", async () => {
    const f = fakePool();
    await createTxRunner(f.pool).inJobTx(SHOP, () => Promise.resolve());
    expect(f.calls[1]!.values).toEqual(["", SHOP, "system"]);
    const g = fakePool();
    await createTxRunner(g.pool).inJobTx(null, () => Promise.resolve());
    expect(g.calls[1]!.values).toEqual(["", "", "system"]);
  });

  it("inAgentTx says the actor is an AI, with no user", async () => {
    const f = fakePool();
    await createTxRunner(f.pool).inAgentTx(SHOP, () => Promise.resolve());
    expect(f.calls[1]!.values).toEqual(["", SHOP, "ai"]);
  });

  it("never puts ids into the SQL text (no injection through a shop id)", async () => {
    const f = fakePool();
    const evil = "'; drop table shops; --";
    await createTxRunner(f.pool).inShopTx(USER, evil, () => Promise.resolve());
    for (const c of f.calls) expect(c.text).not.toContain("drop table");
    expect(f.calls[1]!.values).toEqual([USER, evil, "user"]);
  });

  it("rolls back when the work fails, and still releases the connection", async () => {
    const f = fakePool();
    await expect(
      createTxRunner(f.pool).inShopTx(USER, SHOP, () => Promise.reject(new Error("work failed"))),
    ).rejects.toThrow("work failed");
    expect(f.calls.map((c) => c.text)).toContain("rollback");
    expect(f.calls.map((c) => c.text)).not.toContain("commit");
    expect(f.released).toEqual([false]);
  });

  it("destroys a connection whose rollback failed instead of returning it to the pool", async () => {
    const f = fakePool({ failRollback: true });
    await expect(
      createTxRunner(f.pool).inShopTx(USER, SHOP, () => Promise.reject(new Error("work failed"))),
    ).rejects.toThrow("work failed");
    expect(f.released).toEqual([true]);
  });

  it("a failed set_config rolls back and runs no work", async () => {
    const f = fakePool({ failOn: "set_config" });
    let ran = false;
    await expect(
      createTxRunner(f.pool).inShopTx(USER, SHOP, () => {
        ran = true;
        return Promise.resolve();
      }),
    ).rejects.toThrow("boom");
    expect(ran).toBe(false);
  });
});
