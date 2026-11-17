import {
  DEFAULT_RETENTION,
  LEGAL_TEXT_VERSIONS,
  ONBOARDING_STEPS,
  getOnboardingDefaults,
} from "@chatdukan/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { HttpError } from "../../problem.js";
import { FakeOnboardingRepo } from "../../test-support/fake-onboarding.js";
import { FakeSettingsRepo } from "../../test-support/fake-settings.js";
import { FakePrivacyEnv } from "../../test-support/fake-privacy.js";
import { buildState, createOnboardingService } from "./service.js";
import type { OnboardingShop } from "./service.js";

const SHOP_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const shop: OnboardingShop = {
  id: SHOP_ID,
  status: "onboarding",
  country: "PK",
  language: "ur",
  currency: "PKR",
};

let env: FakePrivacyEnv;
let repo: FakeOnboardingRepo;
let settingsRepo: FakeSettingsRepo;
beforeEach(() => {
  env = new FakePrivacyEnv();
  repo = new FakeOnboardingRepo(env);
  settingsRepo = new FakeSettingsRepo(env);
});
const svc = () =>
  createOnboardingService({ tx: env.tx, repo, privacyRepo: env.repo, settingsRepo });

async function code(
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

const GOOD = {
  channels: { channels: ["website_chat"] },
  payments: { methods: ["cash_on_delivery"] },
  terms: { terms: true, privacy: true },
};

describe("getState", () => {
  it("starts in progress with nothing answered, the country defaults, and explicit steps marked", async () => {
    const s = await svc().getState(USER, shop);
    expect(s.status).toBe("in_progress");
    expect(s.steps.map((x) => x.key)).toEqual([...ONBOARDING_STEPS]);
    expect(s.steps.every((x) => !x.answered)).toBe(true);
    expect(s.steps.filter((x) => x.explicit).map((x) => x.key)).toEqual([
      "channels",
      "payments",
      "terms",
    ]);
    expect(s.defaults["currency"]).toEqual({ currency: "PKR" });
    expect(s.defaults["terms"]).toBeNull();
    expect(env.contexts).toEqual([{ kind: "shop", userId: USER, shopId: SHOP_ID }]);
  });

  it("an active shop is reported as completed", async () => {
    expect((await svc().getState(USER, { ...shop, status: "active" })).status).toBe("completed");
  });
});

describe("saveStep", () => {
  it("saves a valid answer and marks the step answered", async () => {
    const s = await svc().saveStep(USER, shop, "channels", GOOD.channels);
    expect(s.steps.find((x) => x.key === "channels")?.answered).toBe(true);
    expect(s.answers["channels"]).toEqual(GOOD.channels);
  });

  it("refuses a wrong answer with 422 and the field paths, and saves nothing", async () => {
    const r = await code(
      svc().saveStep(USER, shop, "languages", {
        dashboard_language: "ur",
        customer_languages: ["fr"],
      }),
    );
    expect(r.code).toBe("validation_error");
    expect((await svc().getState(USER, shop)).answers).toEqual({});
  });

  it("checks against the shop's own country, not the client", async () => {
    expect(
      (
        await code(
          svc().saveStep(USER, shop, "languages", {
            dashboard_language: "en",
            customer_languages: ["ur", "en"],
          }),
        )
      ).code,
    ).toBe("no error");
    expect(
      (
        await code(
          svc().saveStep(USER, { ...shop, country: "FR" }, "languages", {
            dashboard_language: "en",
            customer_languages: ["ur"],
          }),
        )
      ).code,
    ).toBe("validation_error");
    expect((await code(svc().saveStep(USER, shop, "currency", { currency: "XXX" }))).code).toBe(
      "validation_error",
    );
  });

  it("refuses unknown fields (no shop id or status from the client)", async () => {
    expect(
      (await code(svc().saveStep(USER, shop, "ai", { provider: "openai", shop_id: SHOP_ID }))).code,
    ).toBe("validation_error");
  });

  it("refuses a step on a shop that is not in onboarding", async () => {
    expect(
      (
        await code(
          svc().saveStep(USER, { ...shop, status: "active" }, "ai", { provider: "google" }),
        )
      ).code,
    ).toBe("onboarding_completed");
  });
});

describe("complete", () => {
  async function answerExplicit(): Promise<void> {
    for (const k of ["channels", "payments", "terms"] as const)
      await svc().saveStep(USER, shop, k, GOOD[k]);
  }

  it("refuses while explicit steps are unanswered, naming them, and changes nothing", async () => {
    const r = await code(svc().complete(USER, shop));
    expect(r.code).toBe("onboarding_incomplete");
    expect(r.errors?.map((e) => e.path)).toEqual(["channels", "payments", "terms"]);
    expect(repo.shops[SHOP_ID]).toBeUndefined();
    expect(env.settings.size).toBe(0);
    expect(env.consents).toHaveLength(0);
  });

  it("never fills an explicit step with a default, even when a default exists", async () => {
    expect(getOnboardingDefaults(shop).channels).not.toBeNull();
    expect((await code(svc().complete(USER, shop))).errors?.map((e) => e.path)).toContain(
      "channels",
    );
  });

  it("with the explicit steps answered, finishes with defaults for the rest", async () => {
    await answerExplicit();
    const s = await svc().complete(USER, shop, "req-1");
    expect(s.status).toBe("completed");
    expect(s.completed_at).not.toBeNull();
    expect(repo.shops[SHOP_ID]).toEqual({ status: "active", language: "ur", currency: "PKR" });
    expect(env.settings.get(SHOP_ID)).toEqual(DEFAULT_RETENTION);
    // the answers that have a real home now are stored there (phase 11)
    const stored = await settingsRepo.load(
      { query: () => Promise.reject(new Error("unused")) },
      SHOP_ID,
    );
    expect(stored.settings?.ordering).toEqual({ mode: "automatic", auto_limit_minor: 500000 });
    expect(stored.settings?.ai).toEqual({ provider: "openai" });
    expect(stored.languages).toEqual({ dashboard: "ur", customer: ["ur"] });
    expect(
      env.consents.map((c) => `${c.subject_type}:${c.user_id}:${c.purpose}:${c.text_version}`),
    ).toEqual([
      `member:${USER}:terms:${LEGAL_TEXT_VERSIONS.terms}`,
      `member:${USER}:privacy_notice:${LEGAL_TEXT_VERSIONS.privacy}`,
    ]);
    const a = env.audits[0]!;
    expect(a.action).toBe("onboarding.complete");
    expect(a.actor_type).toBe("user");
    expect(JSON.stringify(a.after)).toContain("website_chat");
  });

  it("uses the merchant's own choices (retention, language, currency, order limit)", async () => {
    await answerExplicit();
    await svc().saveStep(USER, shop, "retention", {
      retention_chat_days: 90,
      retention_media_days: 30,
      ai_memory_days: 180,
    });
    await svc().saveStep(USER, shop, "languages", {
      dashboard_language: "en",
      customer_languages: ["en"],
    });
    await svc().saveStep(USER, shop, "currency", { currency: "USD" });
    await svc().saveStep(USER, shop, "ordering", { mode: "approval", auto_limit_minor: null });
    const s = await svc().complete(USER, shop);
    expect(env.settings.get(SHOP_ID)).toEqual({
      retention_chat_days: 90,
      retention_media_days: 30,
      ai_memory_days: 180,
    });
    expect(repo.shops[SHOP_ID]).toEqual({ status: "active", language: "en", currency: "USD" });
    expect((s.answers["ordering"] as { mode: string }).mode).toBe("approval");
  });

  it("is all or nothing: a failure at the end undoes the settings, consent and answers", async () => {
    await answerExplicit();
    repo.failFinish = true;
    await expect(svc().complete(USER, shop)).rejects.toThrow("finish failed");
    expect(env.settings.size).toBe(0);
    expect(env.consents).toHaveLength(0);
    expect(repo.shops[SHOP_ID]).toBeUndefined();
    expect(
      (await settingsRepo.load({ query: () => Promise.reject(new Error("unused")) }, SHOP_ID))
        .settings,
    ).toBeNull();
    expect((await svc().getState(USER, shop)).status).toBe("in_progress");
  });

  it("an audit failure also undoes everything", async () => {
    await answerExplicit();
    env.failAudit = true;
    await expect(svc().complete(USER, shop)).rejects.toThrow("audit write failed");
    expect(repo.shops[SHOP_ID]).toBeUndefined();
    expect(env.consents).toHaveLength(0);
  });

  it("cannot be done twice, and a finished wizard cannot be edited", async () => {
    await answerExplicit();
    await svc().complete(USER, shop);
    expect((await code(svc().complete(USER, { ...shop, status: "active" }))).code).toBe(
      "onboarding_completed",
    );
    expect((await code(svc().complete(USER, shop))).code).toBe("onboarding_completed");
    expect((await code(svc().saveStep(USER, shop, "ai", { provider: "google" }))).code).toBe(
      "onboarding_completed",
    );
    expect(env.consents).toHaveLength(2);
  });
});

describe("buildState", () => {
  it("answers only what was saved, defaults come from the shop", () => {
    const s = buildState({ answers: { ai: { provider: "google" } }, completedAt: null }, shop);
    expect(s.answers).toEqual({ ai: { provider: "google" } });
    expect(s.steps.find((x) => x.key === "ai")?.answered).toBe(true);
    expect(s.defaults["ai"]).toEqual({ provider: "openai" });
  });
});
