import { describe, expect, it } from "vitest";
import type { Queryable, TxRunner } from "../../../db/pool.js";
import type { FollowupsRepo, TaskRow } from "./repo.js";
import { createFollowupsService } from "./service.js";

// Phase 143: the follow-ups service with in-memory stand-ins (the audit row goes into a recording fake query).
const USER = "11111111-1111-4111-8111-111111111111";
const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CONV = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const TASK = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const open: TaskRow = {
  id: TASK,
  conversationId: CONV,
  title: "Call Ali",
  dueAt: null,
  status: "open",
  doneAt: null,
  createdAt: "2026-12-20T10:00:00.000Z",
};

function make(opts: { markDone?: { task: TaskRow; changed: boolean } | null } = {}) {
  const txCalls: string[] = [];
  const sql: string[] = [];
  const listed: unknown[][] = [];
  const q = {
    query: async (text: string) => {
      sql.push(text);
      return { rows: [] as never[], rowCount: 1 };
    },
  } as unknown as Queryable;
  const tx = {
    inShopTx: async (u: string, s: string, fn: (q: Queryable) => Promise<unknown>) => {
      txCalls.push(`${u} ${s}`);
      return fn(q);
    },
  } as unknown as TxRunner;
  const repo: FollowupsRepo = {
    list: async (_q, s, c, l) => {
      listed.push([s, c, l]);
      return [open];
    },
    markDone: async () =>
      opts.markDone === undefined
        ? { task: { ...open, status: "done", doneAt: "2026-12-20T11:00:00.000Z" }, changed: true }
        : opts.markDone,
  };
  return { s: createFollowupsService({ tx, repo }), txCalls, sql, listed };
}

describe("follow-ups service", () => {
  it("lists in a shop transaction of the person with the shop and conversation passed on; keeps the page size from 1 to 100", async () => {
    const { s, txCalls, listed } = make();
    expect(await s.list(USER, SHOP, CONV)).toHaveLength(1);
    await s.list(USER, SHOP, CONV, 0);
    await s.list(USER, SHOP, CONV, 500);
    expect(txCalls).toEqual([`${USER} ${SHOP}`, `${USER} ${SHOP}`, `${USER} ${SHOP}`]);
    expect(listed.map((l) => l[2])).toEqual([50, 1, 100]);
  });
  it("a bad conversation id or task id is a plain 404 and touches nothing", async () => {
    const { s, txCalls } = make();
    await expect(s.list(USER, SHOP, "nope")).rejects.toMatchObject({
      status: 404,
      code: "conversation_not_found",
    });
    await expect(s.markDone(USER, SHOP, "nope")).rejects.toMatchObject({
      status: 404,
      code: "task_not_found",
    });
    expect(txCalls).toHaveLength(0);
  });
  it("finishing an open task returns the done task and writes one audit row naming the person", async () => {
    const { s, sql } = make();
    const t = await s.markDone(USER, SHOP, TASK, "req-1");
    expect(t).toMatchObject({ id: TASK, status: "done", doneAt: "2026-12-20T11:00:00.000Z" });
    expect(sql).toHaveLength(1);
    expect(sql[0]).toMatch(/insert into public\.audit_logs/);
  });
  it("finishing a task that is already done returns it as it is and writes nothing", async () => {
    const { s, sql } = make({
      markDone: {
        task: { ...open, status: "done", doneAt: "2026-12-19T09:00:00.000Z" },
        changed: false,
      },
    });
    expect((await s.markDone(USER, SHOP, TASK)).doneAt).toBe("2026-12-19T09:00:00.000Z");
    expect(sql).toHaveLength(0);
  });
  it("a task of another shop (or none) is a 404 and writes nothing", async () => {
    const { s, sql } = make({ markDone: null });
    await expect(s.markDone(USER, SHOP, TASK)).rejects.toMatchObject({
      status: 404,
      code: "task_not_found",
    });
    expect(sql).toHaveLength(0);
  });
});
