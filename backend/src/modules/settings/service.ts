import { getCountry, getOnboardingDefaults, validateOnboardingAnswer } from "@chatdukan/shared";
import type {
  OnboardingAnswers,
  OnboardingContext,
  SettingsResponse,
  UpdateSettingsRequest,
} from "@chatdukan/shared";
import { writeAudit } from "../../audit/audit-log.js";
import type { TxRunner } from "../../db/pool.js";
import { HttpError } from "../../problem.js";
import { CurrencyLockedError, ShopNotActiveError } from "./repo.js";
import type { SettingsRepo, StoredLanguages, StoredSettings } from "./repo.js";

/** Facts about the shop, from the verified membership (never from the client). */
export interface SettingsShop extends OnboardingContext {
  id: string;
  name: string;
  timezone: string;
  status: "onboarding" | "active" | "suspended" | "closed";
}

export interface SettingsService {
  get(userId: string, shop: SettingsShop): Promise<SettingsResponse>;
  update(
    userId: string,
    shop: SettingsShop,
    body: UpdateSettingsRequest,
    requestId?: string,
  ): Promise<SettingsResponse>;
}

export const unavailableSettingsService: SettingsService = new Proxy({} as SettingsService, {
  get: () => () =>
    Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured")),
});

const SECTIONS = ["languages", "ordering", "delivery", "ai", "notifications"] as const;

/** Stored values, or the country defaults for what was never saved. */
export function compose(
  shop: SettingsShop,
  settings: StoredSettings | null,
  languages: StoredLanguages | null,
): SettingsResponse {
  const d = getOnboardingDefaults(shop);
  const fallbackOrdering: OnboardingAnswers["ordering"] = d.ordering ?? {
    mode: "approval",
    auto_limit_minor: null,
  };
  return {
    business: {
      name: shop.name,
      business_country: shop.country,
      timezone: shop.timezone,
      currency: shop.currency,
      status: shop.status,
    },
    languages: languages
      ? { dashboard_language: languages.dashboard, customer_languages: languages.customer }
      : (d.languages ?? { dashboard_language: "en", customer_languages: [shop.language] }),
    ordering: settings?.ordering ?? fallbackOrdering,
    delivery: settings?.delivery ?? (d.delivery as OnboardingAnswers["delivery"]),
    ai: settings?.ai ?? (d.ai as OnboardingAnswers["ai"]),
    notifications:
      settings?.notifications ?? (d.notifications as OnboardingAnswers["notifications"]),
    assistant: { available: false, autonomy_level: null },
    editable: { currency: shop.status === "onboarding" },
    customized: settings !== null,
  };
}

export function createSettingsService(deps: { tx: TxRunner; repo: SettingsRepo }): SettingsService {
  const { tx, repo } = deps;

  return {
    get: (userId, shop) =>
      tx.inShopTx(userId, shop.id, async (q) => {
        const { settings, languages } = await repo.load(q, shop.id);
        return compose(shop, settings, languages);
      }),

    async update(userId, shop, body, requestId) {
      if (shop.status !== "onboarding" && shop.status !== "active")
        throw new HttpError(409, "shop_not_active", "This shop cannot be changed right now");

      // Checks that need the shop (country, status), before anything is written. Shapes were checked by the schema.
      const errors: { path: string; message: string }[] = [];
      for (const section of SECTIONS) {
        const value = body[section];
        if (value === undefined) continue;
        const r = validateOnboardingAnswer(section, value, shop);
        if (!r.ok)
          errors.push(
            ...r.errors.map((e) => ({
              path: `${section}.${e.path}`.replace(/\.$/, ""),
              message: e.message,
            })),
          );
      }
      const b = body.business;
      if (
        b?.timezone !== undefined &&
        !(getCountry(shop.country)?.timezones ?? []).includes(b.timezone)
      ) {
        errors.push({
          path: "business.timezone",
          message: "Time zone is not valid for this country",
        });
      }
      if (b?.currency !== undefined) {
        const r = validateOnboardingAnswer("currency", { currency: b.currency }, shop);
        if (!r.ok) errors.push({ path: "business.currency", message: "Unknown currency" });
        else if (shop.status !== "onboarding")
          throw new HttpError(409, "currency_locked", "The currency can no longer be changed");
      }
      if (errors.length > 0)
        throw new HttpError(422, "validation_error", "Validation failed", undefined, {}, errors);

      try {
        return await tx.inShopTx(userId, shop.id, async (q) => {
          const { settings, languages } = await repo.load(q, shop.id);
          const before = compose(shop, settings, languages);

          const basics = {
            ...(b?.name !== undefined ? { name: b.name } : {}),
            ...(b?.timezone !== undefined ? { timezone: b.timezone } : {}),
            ...(b?.currency !== undefined ? { currency: b.currency } : {}),
            ...(body.languages ? { language: body.languages.customer_languages[0] as string } : {}),
          };
          if (Object.keys(basics).length > 0) await repo.updateBasics(q, shop.id, basics);
          if (body.languages) {
            await repo.replaceLanguages(q, shop.id, {
              dashboard: body.languages.dashboard_language,
              customer: body.languages.customer_languages,
            });
          }
          if (body.ordering || body.delivery || body.ai || body.notifications) {
            await repo.upsertSettings(q, shop.id, userId, {
              ordering: body.ordering ?? before.ordering,
              delivery: body.delivery ?? before.delivery,
              ai: body.ai ?? before.ai,
              notifications: body.notifications ?? before.notifications,
            });
          }

          const after: SettingsResponse = {
            ...before,
            business: {
              ...before.business,
              ...(b?.name !== undefined ? { name: b.name } : {}),
              ...(b?.timezone !== undefined ? { timezone: b.timezone } : {}),
              ...(b?.currency !== undefined ? { currency: b.currency } : {}),
            },
            languages: body.languages ?? before.languages,
            ordering: body.ordering ?? before.ordering,
            delivery: body.delivery ?? before.delivery,
            ai: body.ai ?? before.ai,
            notifications: body.notifications ?? before.notifications,
            customized: true,
          };
          // Only the sections that were sent go into the audit row.
          const changed = Object.keys(body) as (keyof UpdateSettingsRequest)[];
          await writeAudit(q, {
            shopId: shop.id,
            actor: { type: "user", id: userId },
            action: "settings.update",
            entityType: "shop",
            entityId: shop.id,
            before: Object.fromEntries(changed.map((k) => [k, before[k]])),
            after: Object.fromEntries(changed.map((k) => [k, after[k]])),
            ...(requestId ? { requestId } : {}),
          });
          return after;
        });
      } catch (err) {
        if (err instanceof CurrencyLockedError)
          throw new HttpError(409, "currency_locked", "The currency can no longer be changed");
        if (err instanceof ShopNotActiveError)
          throw new HttpError(409, "shop_not_active", "This shop cannot be changed right now");
        throw err;
      }
    },
  };
}
