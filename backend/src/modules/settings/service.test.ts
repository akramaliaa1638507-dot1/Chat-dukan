import { beforeEach, describe, expect, it } from "vitest";
import { HttpError } from "../../problem.js";
import { FakePrivacyEnv } from "../../test-support/fake-privacy.js";
import { FakeSettingsRepo } from "../../test-support/fake-settings.js";
import { compose, createSettingsService } from "./service.js";
import type { SettingsShop } from "./service.js";

const SHOP_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const shop: SettingsShop = {
  id: SHOP_ID,
  name: "Ali Store",
  status: "active",
  country: "PK",
  language: "ur",
  currency: "PKR",
  timezone: "Asia/Karachi",
};

let env: FakePrivacyEnv;
let repo: FakeSettingsRepo;
beforeEach(() => {
  env = new FakePrivacyEnv();
  repo = new FakeSettingsRepo(env);
  repo.basics[SHOP_ID] = { status: "active" };
});
const svc = () => createSettingsService({ tx: env.tx, repo });

async function fail(
  p: Promise<unknown>,
): Promise<{ code: string; errors?: { path: string }[] | undefined }> {
  try {
    await p;
    return { code: "no error" };
  } catch (err) {
    return err instanceof HttpError
      ? { code: err.code, errors: (err as unknown as { errors?: { path: string }[] }).errors }
      : { code: String(err) };
  }
}

describe("get", () => {
  it("shows the country defaults until something is saved, and says so", async () => {
    const s = await svc().get(USER, shop);
    expect(s.customized).toBe(false);
    expect(s.business).toEqual({
      name: "Ali Store",
      business_country: "PK",
      timezone: "Asia/Karachi",
      currency: "PKR",
      status: "active",
    });
    expect(s.ordering).toEqual({ mode: "automatic", auto_limit_minor: 500000 });
    expect(s.languages).toEqual({ dashboard_language: "ur", customer_languages: ["ur"] });
    expect(s.delivery.methods).toEqual(["own_riders", "couriers"]);
    expect(s.ai.provider).toBe("openai");
    expect(env.contexts).toEqual([{ kind: "shop", userId: USER, shopId: SHOP_ID }]);
  });

  it("reserves the assistant autonomy setting: not available, no value", async () => {
    expect((await svc().get(USER, shop)).assistant).toEqual({
      available: false,
      autonomy_level: null,
    });
  });

  it("the currency is editable only in onboarding", async () => {
    expect((await svc().get(USER, shop)).editable.currency).toBe(false);
    expect((await svc().get(USER, { ...shop, status: "onboarding" })).editable.currency).toBe(true);
  });

  it("compose falls back to approval mode when the country has no automatic limit", () => {
    const s = compose({ ...shop, country: "ZZ" }, null, null);
    expect(s.ordering).toEqual({ mode: "approval", auto_limit_minor: null });
  });
});

describe("update", () => {
  it("changes one section, keeps the rest, and audits only what was sent", async () => {
    const out = await svc().update(USER, shop, { ai: { provider: "google" } }, "req-1");
    expect(out.ai.provider).toBe("google");
    expect(out.ordering).toEqual({ mode: "automatic", auto_limit_minor: 500000 });
    expect(out.customized).toBe(true);
    expect((await svc().get(USER, shop)).ai.provider).toBe("google");
    const a = env.audits[0]!;
    expect(a.action).toBe("settings.update");
    expect(a.actor_type).toBe("user");
    expect(a.before).toEqual({ ai: { provider: "openai" } });
    expect(a.after).toEqual({ ai: { provider: "google" } });
  });

  it("changes name and time zone through the controlled function, and the returned business reflects them", async () => {
    const out = await svc().update(USER, shop, {
      business: { name: "Ali General Store", timezone: "Asia/Karachi" },
    });
    expect(out.business.name).toBe("Ali General Store");
    expect(repo.basics[SHOP_ID]).toEqual({
      status: "active",
      name: "Ali General Store",
      timezone: "Asia/Karachi",
    });
  });

  it("languages: replaces the set and makes the first customer language the shop default", async () => {
    const out = await svc().update(USER, shop, {
      languages: { dashboard_language: "en", customer_languages: ["en", "ur"] },
    });
    expect(out.languages).toEqual({ dashboard_language: "en", customer_languages: ["en", "ur"] });
    expect(repo.basics[SHOP_ID]?.language).toBe("en");
    expect((await svc().get(USER, shop)).languages.customer_languages).toEqual(["en", "ur"]);
  });

  it("ordering: automatic needs a limit, approval drops it", async () => {
    const out = await svc().update(USER, shop, {
      ordering: { mode: "approval", auto_limit_minor: null },
    });
    expect(out.ordering).toEqual({ mode: "approval", auto_limit_minor: null });
  });

  it("refuses answers that do not fit the shop's country (422 with the section in the path), and changes nothing", async () => {
    const r = await fail(
      svc().update(USER, shop, {
        languages: { dashboard_language: "en", customer_languages: ["fr"] },
      }),
    );
    expect(r.code).toBe("validation_error");
    expect(r.errors?.[0]?.path).toBe("languages.customer_languages");
    const tz = await fail(svc().update(USER, shop, { business: { timezone: "Europe/Paris" } }));
    expect(tz.errors?.[0]?.path).toBe("business.timezone");
    expect(env.audits).toHaveLength(0);
    expect(repo.basics[SHOP_ID]).toEqual({ status: "active" });
  });

  it("the currency: locked once the shop is active (409), allowed while in onboarding", async () => {
    expect((await fail(svc().update(USER, shop, { business: { currency: "USD" } }))).code).toBe(
      "currency_locked",
    );
    expect((await fail(svc().update(USER, shop, { business: { currency: "XXX" } }))).code).toBe(
      "validation_error",
    );
    repo.basics[SHOP_ID] = { status: "onboarding" };
    const out = await svc().update(
      USER,
      { ...shop, status: "onboarding" },
      { business: { currency: "USD" } },
    );
    expect(out.business.currency).toBe("USD");
  });

  it("refuses a shop that is suspended or closed", async () => {
    for (const status of ["suspended", "closed"] as const) {
      expect(
        (await fail(svc().update(USER, { ...shop, status }, { ai: { provider: "google" } }))).code,
      ).toBe("shop_not_active");
    }
  });

  it("is all or nothing: an audit failure undoes every change", async () => {
    env.failAudit = true;
    await expect(
      svc().update(USER, shop, {
        ai: { provider: "google" },
        languages: { dashboard_language: "en", customer_languages: ["en"] },
      }),
    ).rejects.toThrow("audit write failed");
    expect((await svc().get(USER, shop)).customized).toBe(false);
    expect(repo.basics[SHOP_ID]?.language).toBeUndefined();
  });

  it("several sections at once are one change and one audit row", async () => {
    await svc().update(USER, shop, {
      ai: { provider: "anthropic" },
      notifications: { channels: ["web"] },
      delivery: { methods: ["couriers"] },
    });
    expect(env.audits).toHaveLength(1);
    expect(Object.keys(env.audits[0]!.after as object).sort()).toEqual([
      "ai",
      "delivery",
      "notifications",
    ]);
  });
});
