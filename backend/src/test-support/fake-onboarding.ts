import type { Queryable } from "../db/pool.js";
import { OnboardingFrozenError } from "../modules/onboarding/repo.js";
import type { OnboardingRepo, OnboardingRow } from "../modules/onboarding/repo.js";
import type { FakePrivacyEnv } from "./fake-privacy.js";

interface Stored {
  answers: Record<string, unknown>;
  completedAt: string | null;
  completedBy: string | null;
}

/**
 * In-memory onboarding storage for tests. Its state lives in FakePrivacyEnv.state, so a failed transaction rolls it back
 * together with the settings and consent rows (the wizard finishes all or nothing). Mimics the frozen rule and the
 * "only an onboarding shop can be finished" rule of private.complete_onboarding. It does NOT test the SQL.
 */
export class FakeOnboardingRepo implements OnboardingRepo {
  failFinish = false;

  constructor(private readonly env: FakePrivacyEnv) {}

  private get rows(): Record<string, Stored> {
    return (this.env.state["onboarding"] ??= {}) as Record<string, Stored>;
  }

  /** Shops and their status as the database would hold them. */
  get shops(): Record<string, { status: string; language?: string; currency?: string }> {
    return (this.env.state["shops"] ??= {}) as Record<
      string,
      { status: string; language?: string; currency?: string }
    >;
  }

  private toRow(s: Stored): OnboardingRow {
    return { answers: structuredClone(s.answers), completedAt: s.completedAt };
  }

  load(_q: Queryable, shopId: string): Promise<OnboardingRow | null> {
    const s = this.rows[shopId];
    return Promise.resolve(s ? this.toRow(s) : null);
  }

  saveAnswer(_q: Queryable, shopId: string, step: string, value: unknown): Promise<OnboardingRow> {
    const s = (this.rows[shopId] ??= { answers: {}, completedAt: null, completedBy: null });
    if (s.completedAt) return Promise.reject(new OnboardingFrozenError());
    s.answers[step] = structuredClone(value);
    return Promise.resolve(this.toRow(s));
  }

  markComplete(
    _q: Queryable,
    shopId: string,
    userId: string,
    answers: Record<string, unknown>,
  ): Promise<void> {
    const s = (this.rows[shopId] ??= { answers: {}, completedAt: null, completedBy: null });
    if (s.completedAt) return Promise.reject(new OnboardingFrozenError());
    s.answers = structuredClone(answers);
    s.completedAt = "2026-11-04T10:00:00.000Z";
    s.completedBy = userId;
    return Promise.resolve();
  }

  recordTermsAcceptance(
    _q: Queryable,
    shopId: string,
    userId: string,
    versions: { terms: string; privacy: string },
  ): Promise<void> {
    for (const [purpose, v] of [
      ["terms", versions.terms],
      ["privacy_notice", versions.privacy],
    ] as const) {
      this.env.consents.push({
        id: String(this.env.consents.length + 1),
        shop_id: shopId,
        subject_type: "member",
        customer_id: null,
        user_id: userId,
        purpose,
        granted: true,
        channel: "in_app",
        text_version: v,
        source: "merchant_recorded",
        created_at: "2026-11-04T10:00:00.000Z",
      });
    }
    return Promise.resolve();
  }

  finishShop(_q: Queryable, shopId: string, language: string, currency: string): Promise<void> {
    if (this.failFinish) return Promise.reject(new Error("finish failed"));
    const shop = (this.shops[shopId] ??= { status: "onboarding" });
    if (shop.status !== "onboarding") return Promise.reject(new OnboardingFrozenError());
    shop.status = "active";
    shop.language = language;
    shop.currency = currency;
    return Promise.resolve();
  }
}
