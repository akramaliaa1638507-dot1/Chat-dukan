import { describe, expect, it } from "vitest";
import type { Queryable } from "../db/pool.js";
import { writeAudit } from "./audit-log.js";

const SHOP = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";
const RUN = "33333333-3333-4333-8333-333333333333";
const BOSS = "44444444-4444-4444-8444-444444444444";

function recorder(): { q: Queryable; calls: { text: string; values: unknown[] }[] } {
  const calls: { text: string; values: unknown[] }[] = [];
  const q: Queryable = {
    query: (text, values) => {
      calls.push({ text, values: values ?? [] });
      return Promise.resolve({ rows: [], rowCount: 1 });
    },
  };
  return { q, calls };
}

describe("writeAudit", () => {
  it("writes one insert with the actor, redacted data and no RETURNING", async () => {
    const { q, calls } = recorder();
    await writeAudit(q, {
      shopId: SHOP,
      actor: { type: "user", id: USER },
      action: "role.change",
      entityType: "membership",
      entityId: "abc",
      before: { role_key: "staff", password: "x" },
      after: { role_key: "admin" },
      requestId: "req-1",
      ip: "203.0.113.5",
      userAgent: "agent/1",
    });
    expect(calls).toHaveLength(1);
    const c = calls[0]!;
    expect(c.text).toContain("insert into public.audit_logs");
    expect(c.text.toLowerCase()).not.toContain("returning");
    const v = c.values;
    expect(v[0]).toBe(SHOP);
    expect(v[1]).toBe("user");
    expect(v[2]).toBe(USER);
    expect(v[3]).toBeNull();
    expect(v[4]).toBeNull();
    expect(v[5]).toBe("role.change");
    expect(JSON.parse(v[8] as string)).toEqual({ role_key: "staff", password: "[redacted]" });
    expect(JSON.parse(v[9] as string)).toEqual({ role_key: "admin" });
    expect(v[10]).toBe("req-1");
  });

  it("a system row has no actor id", async () => {
    const { q, calls } = recorder();
    await writeAudit(q, {
      shopId: SHOP,
      actor: { type: "system" },
      action: "job.run",
      entityType: "job",
    });
    expect(calls[0]!.values[1]).toBe("system");
    expect(calls[0]!.values[2]).toBeNull();
    expect(calls[0]!.values[8]).toBeNull();
    expect(calls[0]!.values[9]).toBeNull();
  });

  it("an AI row carries the run id and the approver", async () => {
    const { q, calls } = recorder();
    await writeAudit(q, {
      shopId: SHOP,
      actor: { type: "ai", id: USER, agentRunId: RUN, approvedBy: BOSS },
      action: "refund.request",
      entityType: "refund",
    });
    expect(calls[0]!.values[1]).toBe("ai");
    expect(calls[0]!.values[3]).toBe(RUN);
    expect(calls[0]!.values[4]).toBe(BOSS);
  });

  it("refuses bad names and ids BEFORE touching the database", async () => {
    const bad = [
      { action: "Bad Action", entityType: "x_y" },
      { action: "oneword", entityType: "x_y" },
      { action: "a.b", entityType: "Bad" },
      { action: "a.b", entityType: "x" },
    ];
    for (const b of bad) {
      const { q, calls } = recorder();
      await expect(
        writeAudit(q, { shopId: SHOP, actor: { type: "system" }, ...b }),
      ).rejects.toThrow();
      expect(calls).toHaveLength(0);
    }
    const { q, calls } = recorder();
    await expect(
      writeAudit(q, { shopId: "nope", actor: { type: "system" }, action: "a.b", entityType: "xy" }),
    ).rejects.toThrow();
    await expect(
      writeAudit(q, {
        shopId: SHOP,
        actor: { type: "user", id: "nope" },
        action: "a.b",
        entityType: "xy",
      }),
    ).rejects.toThrow();
    await expect(
      writeAudit(q, {
        shopId: SHOP,
        actor: { type: "ai", id: USER, agentRunId: "nope" },
        action: "a.b",
        entityType: "xy",
      }),
    ).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });

  it("lets a database failure through, so the caller's transaction rolls back", async () => {
    const q: Queryable = { query: () => Promise.reject(new Error("db down")) };
    await expect(
      writeAudit(q, { shopId: SHOP, actor: { type: "system" }, action: "a.b", entityType: "xy" }),
    ).rejects.toThrow("db down");
  });

  it("cuts long free-text fields", async () => {
    const { q, calls } = recorder();
    await writeAudit(q, {
      shopId: SHOP,
      actor: { type: "system" },
      action: "a.b",
      entityType: "xy",
      entityId: "e".repeat(500),
      requestId: "r".repeat(500),
      ip: "1".repeat(500),
      userAgent: "u".repeat(500),
    });
    const v = calls[0]!.values;
    expect((v[7] as string).length).toBe(100);
    expect((v[10] as string).length).toBe(100);
    expect((v[11] as string).length).toBe(64);
    expect((v[12] as string).length).toBe(200);
  });
});
