import { describe, expect, it } from "vitest";
import type { Queryable, TxRunner } from "../../db/pool.js";
import { HttpError } from "../../problem.js";
import type { StockOps } from "../inventory/stock.js";
import { createFulfilmentService } from "./fulfilment.js";
import type { OrderRow, OrdersRepo } from "./repo.js";

// Phase 119: the reaction of an order to its delivery, with in-memory stand-ins. The SQL and the order trigger are tested elsewhere (supabase/tests).
const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ORDER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const code = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return e instanceof HttpError ? e.code : "other";
  }
};

function setup(status: string, o: { paid?: boolean; holds?: number; stale?: boolean } = {}) {
  const st = {
    order: { id: ORDER, status, version: 3 } as Pick<OrderRow, "id" | "status" | "version">,
    audits: [] as string[],
    commits: 0,
    txKinds: [] as string[],
  };
  const repo = {
    get: async () => st.order as OrderRow,
    transition: async (
      _q: Queryable,
      _s: string,
      _id: string,
      t: { version: number; from: string; to: string; cancelReason: string | null },
    ) => {
      if (
        o.stale ||
        t.version !== st.order.version ||
        t.from !== st.order.status ||
        t.cancelReason !== null
      )
        return null;
      st.order = { ...st.order, status: t.to, version: st.order.version + 1 };
      return st.order as OrderRow;
    },
  } as unknown as OrdersRepo;
  const stock = {
    commit: async () => {
      st.commits += 1;
      return Array.from({ length: o.holds ?? 1 }, () => ({}) as never);
    },
  } as unknown as StockOps;
  const q: Queryable = {
    query: async (sql: string, values?: unknown[]) => {
      if (sql.includes("audit_logs"))
        st.audits.push(
          String((values ?? []).find((v) => typeof v === "string" && /^order\.[a-z_]+$/.test(v))),
        );
      return { rows: [] as never[], rowCount: 0 };
    },
  };
  const tx = {
    inJobTx: (_s: string, fn: (q: Queryable) => Promise<unknown>) => {
      st.txKinds.push("job");
      return fn(q);
    },
    inShopTx: () => {
      throw new Error("no");
    },
    inAgentTx: () => {
      throw new Error("no");
    },
    inUserTx: () => {
      throw new Error("no");
    },
  } as unknown as TxRunner;
  const svc = createFulfilmentService({ tx, repo, stock, paid: async () => o.paid === true });
  return { st, svc };
}

describe("startFulfilling", () => {
  it("moves a confirmed order to fulfilling, writes an audit row, in a job transaction", async () => {
    const { st, svc } = setup("confirmed");
    expect(await svc.startFulfilling(SHOP, ORDER)).toEqual({ moved: true });
    expect(st.order).toMatchObject({ status: "fulfilling", version: 4 });
    expect(st.audits).toEqual(["order.fulfilling"]);
    expect(st.txKinds).toEqual(["job"]);
  });
  it("is silent and writes nothing for any other status, and repeating it changes nothing", async () => {
    for (const status of ["accepted", "fulfilling", "completed", "cancelled"]) {
      const { st, svc } = setup(status);
      expect(await svc.startFulfilling(SHOP, ORDER)).toEqual({ moved: false });
      expect(st.audits).toEqual([]);
    }
    const { svc } = setup("confirmed");
    await svc.startFulfilling(SHOP, ORDER);
    expect(await svc.startFulfilling(SHOP, ORDER)).toEqual({ moved: false });
  });
  it("a changed version is a 409 version_conflict (the handler tries again later)", async () => {
    expect(await code(setup("confirmed", { stale: true }).svc.startFulfilling(SHOP, ORDER))).toBe(
      "version_conflict",
    );
  });
});

describe("commitDelivered", () => {
  it("turns the holds of an order that is on its way into a sale, with an audit row", async () => {
    const { st, svc } = setup("fulfilling");
    expect(await svc.commitDelivered(SHOP, ORDER)).toEqual({ committed: true });
    expect(st.commits).toBe(1);
    expect(st.audits).toEqual(["order.stock_committed"]);
  });
  it("does nothing for an order that is not fulfilling, and nothing is audited when no hold was live", async () => {
    for (const status of ["confirmed", "completed", "cancelled"]) {
      const { st, svc } = setup(status);
      expect(await svc.commitDelivered(SHOP, ORDER)).toEqual({ committed: false });
      expect(st.commits).toBe(0);
    }
    const { st, svc } = setup("fulfilling", { holds: 0 });
    expect(await svc.commitDelivered(SHOP, ORDER)).toEqual({ committed: false });
    expect(st.audits).toEqual([]);
  });
});

describe("completeIfPaid", () => {
  it("completes a fulfilling order whose payment is confirmed", async () => {
    const { st, svc } = setup("fulfilling", { paid: true });
    expect(await svc.completeIfPaid(SHOP, ORDER)).toEqual({ completed: true });
    expect(st.order.status).toBe("completed");
    expect(st.audits).toEqual(["order.complete"]);
  });
  it("waits while the payment is not confirmed (a cash on delivery order before the settlement)", async () => {
    const { st, svc } = setup("fulfilling", { paid: false });
    expect(await svc.completeIfPaid(SHOP, ORDER)).toEqual({ completed: false, reason: "not_paid" });
    expect(st.order.status).toBe("fulfilling");
  });
  it("leaves an order that is not fulfilling alone, a cancelled one included", async () => {
    for (const status of ["confirmed", "completed", "cancelled"])
      expect(await setup(status, { paid: true }).svc.completeIfPaid(SHOP, ORDER)).toEqual({
        completed: false,
        reason: "not_fulfilling",
      });
  });
});
