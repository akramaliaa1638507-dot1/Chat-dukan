import type { Queryable } from "../../db/pool.js";

export class OnboardingFrozenError extends Error {
  constructor() {
    super("onboarding is already completed");
    this.name = "OnboardingFrozenError";
  }
}

export interface OnboardingRow {
  answers: Record<string, unknown>;
  completedAt: string | null;
}

/** Storage for the wizard. Every function runs on the Queryable of an open shop transaction (row level security on). */
export interface OnboardingRepo {
  load(q: Queryable, shopId: string): Promise<OnboardingRow | null>;
  /** Adds or replaces the answer of one step. Throws OnboardingFrozenError after completion. */
  saveAnswer(q: Queryable, shopId: string, step: string, value: unknown): Promise<OnboardingRow>;
  /** Stores the final answers and the person who finished. Throws OnboardingFrozenError when already completed. */
  markComplete(
    q: Queryable,
    shopId: string,
    userId: string,
    answers: Record<string, unknown>,
  ): Promise<void>;
  /** The member accepts the terms and the privacy notice (never ticked for them): two consent rows. */
  recordTermsAcceptance(
    q: Queryable,
    shopId: string,
    userId: string,
    versions: { terms: string; privacy: string },
  ): Promise<void>;
  /** Moves the shop out of onboarding and sets its language and currency (private.complete_onboarding). */
  finishShop(q: Queryable, shopId: string, language: string, currency: string): Promise<void>;
}

const iso = (v: unknown): string | null =>
  v instanceof Date ? v.toISOString() : typeof v === "string" ? v : null;

function frozen(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: string }).code === "CD040";
}

export const pgOnboardingRepo: OnboardingRepo = {
  async load(q, shopId) {
    const { rows } = await q.query<{ answers: Record<string, unknown>; completed_at: unknown }>(
      "select answers, completed_at from public.shop_onboarding where shop_id = $1",
      [shopId],
    );
    const r = rows[0];
    return r ? { answers: r.answers, completedAt: iso(r.completed_at) } : null;
  },

  async saveAnswer(q, shopId, step, value) {
    try {
      const { rows } = await q.query<{ answers: Record<string, unknown>; completed_at: unknown }>(
        `insert into public.shop_onboarding (shop_id, answers)
         values ($1, jsonb_build_object($2::text, $3::jsonb))
         on conflict (shop_id) do update
           set answers = public.shop_onboarding.answers || jsonb_build_object($2::text, $3::jsonb)
         returning answers, completed_at`,
        [shopId, step, JSON.stringify(value)],
      );
      const r = rows[0];
      if (!r) throw new Error("onboarding row missing");
      return { answers: r.answers, completedAt: iso(r.completed_at) };
    } catch (err) {
      if (frozen(err)) throw new OnboardingFrozenError();
      throw err;
    }
  },

  async markComplete(q, shopId, userId, answers) {
    try {
      const { rows } = await q.query(
        `insert into public.shop_onboarding (shop_id, answers, completed_at, completed_by)
         values ($1, $3::jsonb, now(), $2)
         on conflict (shop_id) do update set answers = excluded.answers, completed_at = excluded.completed_at, completed_by = excluded.completed_by
         returning shop_id`,
        [shopId, userId, JSON.stringify(answers)],
      );
      if (rows.length === 0) throw new Error("onboarding row missing");
    } catch (err) {
      if (frozen(err)) throw new OnboardingFrozenError();
      throw err;
    }
  },

  async recordTermsAcceptance(q, shopId, userId, versions) {
    for (const [purpose, version] of [
      ["terms", versions.terms],
      ["privacy_notice", versions.privacy],
    ] as const) {
      await q.query(
        `insert into public.consent_records (shop_id, subject_type, user_id, purpose, granted, channel, text_version, source, recorded_by)
         values ($1, 'member', $2, $3, true, 'in_app', $4, 'merchant_recorded', $2)`,
        [shopId, userId, purpose, version],
      );
    }
  },

  async finishShop(q, shopId, language, currency) {
    try {
      await q.query("select private.complete_onboarding($1, $2, $3)", [shopId, language, currency]);
    } catch (err) {
      if (frozen(err)) throw new OnboardingFrozenError();
      throw err;
    }
  },
};
