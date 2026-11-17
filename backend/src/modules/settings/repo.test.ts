import { describe, expect, it } from "vitest";
import type { Queryable } from "../../db/pool.js";
import {
  CurrencyLockedError,
  ShopNotActiveError,
  applyOnboardingAnswers,
  pgSettingsRepo,
} from "./repo.js";
import type { SettingsRepo } from "./repo.js";

const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

function script(replies: (() => { rows: Record<string, unknown>[] } | Error)[]) {
  const calls: { text: string; values: unknown[] }[] = [];
  let i = 0;
  const q: Queryable = {
    query: (text, values) => {
      calls.push({ text, values: values ?? [] });
      const r = (replies[i++] ?? (() => ({ rows: [] })))();
      return r instanceof Error
        ? Promise.reject(r)
        : Promise.resolve({ rows: r.rows as never[], rowCount: r.rows.length });
    },
  };
  return { q, calls };
}

describe("pgSettingsRepo (parameters and mapping, not the SQL itself)", () => {
  it("load: maps stored columns to the wizard vocabulary, big numbers to numbers", async () => {
    const s = script([
      () => ({
        rows: [
          {
            order_mode: "automatic",
            auto_order_limit_minor: "500000",
            delivery_methods: ["own_riders"],
            ai_provider_key: "google",
            notification_prefs: { channels: ["web"] },
          },
        ],
      }),
      () => ({
        rows: [
          { language_code: "ur", role: "customer" },
          { language_code: "en", role: "dashboard" },
          { language_code: "en", role: "customer" },
        ],
      }),
    ]);
    const r = await pgSettingsRepo.load(s.q, SHOP);
    expect(r.settings).toEqual({
      ordering: { mode: "automatic", auto_limit_minor: 500000 },
      delivery: { methods: ["own_riders"] },
      ai: { provider: "google" },
      notifications: { channels: ["web"] },
    });
    expect(r.languages).toEqual({ dashboard: "en", customer: ["ur", "en"] });
    expect(s.calls.every((c) => c.values[0] === SHOP && c.text.includes("shop_id = $1"))).toBe(
      true,
    );
  });

  it("load: null when nothing is stored, and null languages when the set is incomplete", async () => {
    const none = script([() => ({ rows: [] }), () => ({ rows: [] })]);
    expect(await pgSettingsRepo.load(none.q, SHOP)).toEqual({ settings: null, languages: null });
    const partial = script([
      () => ({ rows: [] }),
      () => ({ rows: [{ language_code: "ur", role: "customer" }] }),
    ]);
    expect((await pgSettingsRepo.load(partial.q, SHOP)).languages).toBeNull();
  });

  it("upsertSettings sends the columns in order, notification channels as JSON, and the person", async () => {
    const s = script([]);
    await pgSettingsRepo.upsertSettings(s.q, SHOP, USER, {
      ordering: { mode: "approval", auto_limit_minor: null },
      delivery: { methods: ["own_riders", "couriers"] },
      ai: { provider: "openai" },
      notifications: { channels: ["web", "email"] },
    });
    expect(s.calls[0]!.values).toEqual([
      SHOP,
      "approval",
      null,
      ["own_riders", "couriers"],
      "openai",
      '{"channels":["web","email"]}',
      USER,
    ]);
    expect(s.calls[0]!.text).toContain("on conflict (shop_id) do update");
  });

  it("replaceLanguages deletes this shop's rows, then inserts one dashboard and each customer language", async () => {
    const s = script([]);
    await pgSettingsRepo.replaceLanguages(s.q, SHOP, { dashboard: "en", customer: ["ur", "en"] });
    expect(s.calls).toHaveLength(4);
    expect(s.calls[0]!.text).toContain("delete from public.shop_languages where shop_id = $1");
    expect(s.calls.slice(1).map((c) => c.values)).toEqual([
      [SHOP, "en"],
      [SHOP, "ur"],
      [SHOP, "en"],
    ]);
    expect(s.calls[1]!.text).toContain("'dashboard'");
  });

  it("updateBasics passes null for what is not changed and maps the database refusals", async () => {
    const ok = script([]);
    await pgSettingsRepo.updateBasics(ok.q, SHOP, { name: "New" });
    expect(ok.calls[0]!.values).toEqual([SHOP, "New", null, null, null]);
    expect(ok.calls[0]!.text).toContain("private.update_shop_basics");
    const locked = script([() => Object.assign(new Error("x"), { code: "CD041" })]);
    await expect(
      pgSettingsRepo.updateBasics(locked.q, SHOP, { currency: "USD" }),
    ).rejects.toBeInstanceOf(CurrencyLockedError);
    const inactive = script([() => Object.assign(new Error("x"), { code: "CD040" })]);
    await expect(
      pgSettingsRepo.updateBasics(inactive.q, SHOP, { name: "x" }),
    ).rejects.toBeInstanceOf(ShopNotActiveError);
    const other = script([() => Object.assign(new Error("boom"), { code: "XX000" })]);
    await expect(pgSettingsRepo.updateBasics(other.q, SHOP, { name: "x" })).rejects.toThrow("boom");
  });

  it("applyOnboardingAnswers stores the four answers and the language set", async () => {
    const seen: string[] = [];
    const fake = {
      upsertSettings: (_q: Queryable, _s: string, _u: string, v: unknown) => (
        seen.push(`settings:${Object.keys(v as object).join(",")}`),
        Promise.resolve()
      ),
      replaceLanguages: (_q: Queryable, _s: string, v: unknown) => (
        seen.push(`languages:${JSON.stringify(v)}`),
        Promise.resolve()
      ),
    } as unknown as SettingsRepo;
    await applyOnboardingAnswers(fake, script([]).q, SHOP, USER, {
      languages: { dashboard_language: "en", customer_languages: ["ur"] },
      ordering: { mode: "approval", auto_limit_minor: null },
      delivery: { methods: ["couriers"] },
      ai: { provider: "google" },
      notifications: { channels: ["web"] },
    } as never);
    expect(seen).toEqual([
      "settings:ordering,delivery,ai,notifications",
      'languages:{"dashboard":"en","customer":["ur"]}',
    ]);
  });
});
