import { describe, expect, it } from "vitest";
import { billingStateSchema } from "@chatdukan/shared";
import type { Queryable } from "../../db/pool.js";
import { createBillingService, readBillingState } from "./service.js";

const SHOP = "33333333-3333-4333-8333-333333333333";
const NOW = Date.parse("2027-01-10T00:00:00Z");
const fake = (plan: object | null, overrides: object[] = [], used: object[] = []): Queryable =>
  ({ query: async (sql: string) => ({ rows: sql.includes("public.plans") ? (plan ? [plan] : []) : sql.includes("shop_limit_overrides") ? overrides : used }) }) as unknown as Queryable;
const trial = { code: "trial", name: "Free trial", limits: { voice_minute: 30, sms: 20 }, status: null, grace_until: null, period_start: "2027-01-01T00:00:00Z", period_end: null, trial_ends: "2027-01-15T00:00:00Z" };

describe("billing state", () => {
  it("shows voice in minutes, a shop exception wins and 80 percent warns", async () => {
    const s = billingStateSchema.parse(await readBillingState(fake(trial, [{ meter_key: "sms", max_per_period: null }], [{ meter_key: "voice_minute", quantity: 1500 }]), SHOP, true, NOW));
    expect(s.in_force).toBe(true);
    expect(s.meters.find((m) => m.meter === "voice_minute")).toEqual({ meter: "voice_minute", used: 25, limit: 30, near_limit: true, extra: 0 });
    expect(s.meters.find((m) => m.meter === "sms")?.limit).toBeNull();
    expect(s.meters.find((m) => m.meter === "ai_message")?.limit).toBe(0);
  });
  it("an ended trial is not in force", async () => {
    expect((await readBillingState(fake(trial), SHOP, true, Date.parse("2027-02-01T00:00:00Z"))).in_force).toBe(false);
  });
  it("bad admin input is refused before the database is touched", async () => {
    const never = () => Promise.reject(new Error("touched"));
    const service = createBillingService({ tx: { inShopTx: never, inUserTx: never }, enforced: false });
    await expect(service.adminSavePlan(SHOP, { code: "X" })).rejects.toMatchObject({ status: 422 });
    await expect(service.adminSetOverride(SHOP, { action: "set", shop_id: SHOP, meter: "sms", max: -1, reason: "x" })).rejects.toMatchObject({ status: 422 });
    await expect(service.adminShops(SHOP, { extra: "1" })).rejects.toMatchObject({ status: 422 });
  });
});
