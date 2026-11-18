import type { OnboardingAnswers } from "@chatdukan/shared";
import type { Queryable } from "../../db/pool.js";

export class CurrencyLockedError extends Error {
  constructor() {
    super("the currency can only be changed while the shop is in onboarding");
    this.name = "CurrencyLockedError";
  }
}
export class ShopNotActiveError extends Error {
  constructor() {
    super("shop settings cannot be changed in this status");
    this.name = "ShopNotActiveError";
  }
}

/** What is stored in shop_settings, in the vocabulary of the wizard answers. */
export interface StoredSettings {
  ordering: OnboardingAnswers["ordering"];
  delivery: OnboardingAnswers["delivery"];
  ai: OnboardingAnswers["ai"];
  notifications: OnboardingAnswers["notifications"];
}

export interface StoredLanguages {
  dashboard: string;
  customer: string[];
}

export interface BasicsChange {
  name?: string;
  language?: string;
  timezone?: string;
  currency?: string;
}

/** Storage for settings. Every function runs on the Queryable of an open shop transaction (row level security on). */
export interface SettingsRepo {
  load(
    q: Queryable,
    shopId: string,
  ): Promise<{ settings: StoredSettings | null; languages: StoredLanguages | null }>;
  upsertSettings(q: Queryable, shopId: string, userId: string, s: StoredSettings): Promise<void>;
  /** Replaces the whole language set (one dashboard language, at least one customer language). */
  replaceLanguages(q: Queryable, shopId: string, l: StoredLanguages): Promise<void>;
  /** Name, default language, time zone and (onboarding only) currency, through private.update_shop_basics. */
  updateBasics(q: Queryable, shopId: string, change: BasicsChange): Promise<void>;
}

function code(err: unknown): string | undefined {
  return typeof err === "object" && err !== null ? (err as { code?: string }).code : undefined;
}

export const pgSettingsRepo: SettingsRepo = {
  async load(q, shopId) {
    const { rows } = await q.query<{
      order_mode: string;
      auto_order_limit_minor: string | number | null;
      delivery_methods: string[];
      ai_provider_key: string;
      notification_prefs: { channels: string[] };
    }>(
      "select order_mode, auto_order_limit_minor, delivery_methods, ai_provider_key, notification_prefs from public.shop_settings where shop_id = $1",
      [shopId],
    );
    const r = rows[0];
    const { rows: langs } = await q.query<{ language_code: string; role: string }>(
      "select language_code, role from public.shop_languages where shop_id = $1 order by role, language_code",
      [shopId],
    );
    const dashboard = langs.find((l) => l.role === "dashboard")?.language_code;
    const customer = langs.filter((l) => l.role === "customer").map((l) => l.language_code);
    return {
      settings: r
        ? {
            ordering: {
              mode: r.order_mode as "automatic" | "approval",
              auto_limit_minor:
                r.auto_order_limit_minor === null ? null : Number(r.auto_order_limit_minor),
            },
            delivery: { methods: r.delivery_methods as OnboardingAnswers["delivery"]["methods"] },
            ai: { provider: r.ai_provider_key as OnboardingAnswers["ai"]["provider"] },
            notifications: {
              channels: r.notification_prefs
                .channels as OnboardingAnswers["notifications"]["channels"],
            },
          }
        : null,
      languages: dashboard && customer.length > 0 ? { dashboard, customer } : null,
    };
  },

  async upsertSettings(q, shopId, userId, s) {
    await q.query(
      `insert into public.shop_settings (shop_id, order_mode, auto_order_limit_minor, delivery_methods, ai_provider_key, notification_prefs, updated_by)
       values ($1, $2, $3, $4, $5, $6::jsonb, $7)
       on conflict (shop_id) do update set
         order_mode = excluded.order_mode,
         auto_order_limit_minor = excluded.auto_order_limit_minor,
         delivery_methods = excluded.delivery_methods,
         ai_provider_key = excluded.ai_provider_key,
         notification_prefs = excluded.notification_prefs,
         updated_by = excluded.updated_by`,
      [
        shopId,
        s.ordering.mode,
        s.ordering.auto_limit_minor,
        s.delivery.methods,
        s.ai.provider,
        JSON.stringify({ channels: s.notifications.channels }),
        userId,
      ],
    );
  },

  async replaceLanguages(q, shopId, l) {
    await q.query("delete from public.shop_languages where shop_id = $1", [shopId]);
    await q.query(
      "insert into public.shop_languages (shop_id, language_code, role) values ($1, $2, 'dashboard')",
      [shopId, l.dashboard],
    );
    for (const c of l.customer) {
      await q.query(
        "insert into public.shop_languages (shop_id, language_code, role) values ($1, $2, 'customer')",
        [shopId, c],
      );
    }
  },

  async updateBasics(q, shopId, change) {
    try {
      await q.query("select private.update_shop_basics($1, $2, $3, $4, $5)", [
        shopId,
        change.name ?? null,
        change.language ?? null,
        change.timezone ?? null,
        change.currency ?? null,
      ]);
    } catch (err) {
      if (code(err) === "CD041") throw new CurrencyLockedError();
      if (code(err) === "CD040") throw new ShopNotActiveError();
      throw err;
    }
  },
};

/** The wizard answers that now have a real home. Used when onboarding finishes (docs/01 section 22 item 4). */
export async function applyOnboardingAnswers(
  repo: SettingsRepo,
  q: Queryable,
  shopId: string,
  userId: string,
  a: OnboardingAnswers,
): Promise<void> {
  await repo.upsertSettings(q, shopId, userId, {
    ordering: a.ordering,
    delivery: a.delivery,
    ai: a.ai,
    notifications: a.notifications,
  });
  await repo.replaceLanguages(q, shopId, {
    dashboard: a.languages.dashboard_language,
    customer: a.languages.customer_languages,
  });
}
