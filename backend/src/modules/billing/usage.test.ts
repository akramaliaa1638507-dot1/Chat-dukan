import { describe, expect, it } from "vitest";
import type { Queryable } from "../../db/pool.js";
import { consumeUsage, usageGate } from "./usage.js";

const db = (opts: { usedAfter?: number; seen?: boolean; trialEnds?: string }) =>
  ({
    query: async (sql: string) => {
      if (sql.startsWith("insert into public.usage_records")) return { rows: [], rowCount: opts.seen ? 0 : 1 };
      if (sql.startsWith("select s.status")) return { rows: [{ status: null, grace_until: null, limits: { sms: 5 }, period_start: "2027-01-01", trial_ends: opts.trialEnds ?? "2027-01-15" }] };
      if (sql.startsWith("update")) return { rows: [{ quantity: opts.usedAfter ?? 1 }] };
      return { rows: [], rowCount: 1 };
    },
  }) as unknown as Queryable;
const use = (q: Queryable) => consumeUsage(q, { shopId: "s", meter: "sms", quantity: 1, key: "k", nowMs: Date.parse("2027-01-02") });

describe("usage", () => {
  it("counts up to the limit and no further", async () => {
    await expect(use(db({ usedAfter: 5 }))).resolves.toBeUndefined();
    await expect(use(db({ usedAfter: 6 }))).rejects.toThrow("limit_reached");
  });
  it("counts voice in seconds against a limit in minutes", async () => {
    const voice = (usedAfter: number) => ({
      query: async (sql: string) => {
        if (sql.startsWith("select s.status")) return { rows: [{ status: null, grace_until: null, limits: { voice_minute: 1 }, period_start: "2027-01-01", trial_ends: "2027-01-15" }] };
        if (sql.startsWith("update")) return { rows: [{ quantity: usedAfter }] };
        return { rows: [], rowCount: 1 };
      },
    }) as unknown as Queryable;
    const input = { shopId: "s", meter: "voice_minute" as const, quantity: 30, key: "v", nowMs: Date.parse("2027-01-02") };
    expect(await usageGate((fn) => fn(voice(60)), input)).toBe(true);
    expect(await usageGate((fn) => fn(voice(61)), input)).toBe(false);
  });
  it("takes only the part above the limit from the prepaid balance", async () => {
    const spent: unknown[] = [];
    const withBalance = {
      query: async (sql: string, params?: unknown[]) => {
        if (sql.startsWith("update public.usage_topups")) {
          spent.push(params?.[2]);
          return { rows: [], rowCount: 1 };
        }
        return db({ usedAfter: 7 }).query(sql, params);
      },
    } as unknown as Queryable;
    await expect(consumeUsage(withBalance, { shopId: "s", meter: "sms", quantity: 3, key: "t", nowMs: Date.parse("2027-01-02") })).resolves.toBeUndefined();
    expect(spent).toEqual([2]);
  });
  it("stops after the trial and counts a key once", async () => {
    await expect(use(db({ trialEnds: "2027-01-01" }))).rejects.toThrow("no_plan");
    await expect(use(db({ seen: true, usedAfter: 99 }))).resolves.toBeUndefined();
  });
});
