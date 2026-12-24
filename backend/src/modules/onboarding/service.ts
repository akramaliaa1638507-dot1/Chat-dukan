import {
  LEGAL_TEXT_VERSIONS,
  ONBOARDING_STEPS,
  getOnboardingDefaults,
  isExplicitStep,
  resolveAnswers,
  validateOnboardingAnswer,
} from "@chatdukan/shared";
import type {
  OnboardingAnswers,
  OnboardingContext,
  OnboardingState,
  OnboardingStep,
} from "@chatdukan/shared";
import { writeAudit } from "../../audit/audit-log.js";
import type { TxRunner } from "../../db/pool.js";
import { HttpError } from "../../problem.js";
import type { PrivacyRepo } from "../privacy/repo.js";
import { applyOnboardingAnswers } from "../settings/repo.js";
import type { SettingsRepo } from "../settings/repo.js";
import { OnboardingFrozenError } from "./repo.js";
import type { OnboardingRepo, OnboardingRow } from "./repo.js";

/** The facts about the shop that the wizard needs. They come from the verified membership, never from the client. */
export interface OnboardingShop extends OnboardingContext {
  id: string;
  status: "onboarding" | "active" | "suspended" | "closed";
}

export interface OnboardingService {
  getState(userId: string, shop: OnboardingShop): Promise<OnboardingState>;
  saveStep(
    userId: string,
    shop: OnboardingShop,
    step: OnboardingStep,
    raw: unknown,
  ): Promise<OnboardingState>;
  complete(userId: string, shop: OnboardingShop, requestId?: string): Promise<OnboardingState>;
}

export const unavailableOnboardingService: OnboardingService = new Proxy({} as OnboardingService, {
  get: () => () =>
    Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured")),
});

export function buildState(row: OnboardingRow | null, shop: OnboardingShop): OnboardingState {
  const saved = row?.answers ?? {};
  const done = shop.status !== "onboarding" || row?.completedAt != null;
  return {
    status: done ? "completed" : "in_progress",
    steps: ONBOARDING_STEPS.map((key) => ({
      key,
      explicit: isExplicitStep(key),
      answered: saved[key] !== undefined,
    })),
    answers: saved,
    defaults: getOnboardingDefaults(shop),
    completed_at: row?.completedAt ?? null,
  };
}

const completed = () => new HttpError(409, "onboarding_completed", "Setup is already finished");

export function createOnboardingService(deps: {
  tx: TxRunner;
  repo: OnboardingRepo;
  privacyRepo: PrivacyRepo;
  settingsRepo: SettingsRepo;
}): OnboardingService {
  const { tx, repo, privacyRepo, settingsRepo } = deps;

  return {
    getState: (userId, shop) =>
      tx.inShopTx(userId, shop.id, async (q) => buildState(await repo.load(q, shop.id), shop)),

    async saveStep(userId, shop, step, raw) {
      if (shop.status !== "onboarding") throw completed();
      const checked = validateOnboardingAnswer(step, raw, shop);
      if (!checked.ok) {
        throw new HttpError(
          422,
          "validation_error",
          "Validation failed",
          undefined,
          {},
          checked.errors,
        );
      }
      try {
        return await tx.inShopTx(userId, shop.id, async (q) =>
          buildState(await repo.saveAnswer(q, shop.id, step, checked.value), shop),
        );
      } catch (err) {
        if (err instanceof OnboardingFrozenError) throw completed();
        throw err;
      }
    },

    async complete(userId, shop, requestId) {
      if (shop.status !== "onboarding") throw completed();
      try {
        return await tx.inShopTx(userId, shop.id, async (q) => {
          const row = await repo.load(q, shop.id);
          if (row?.completedAt) throw completed();
          const { answers, missing } = resolveAnswers(row?.answers ?? {}, shop);
          if (missing.length > 0) {
            throw new HttpError(
              422,
              "onboarding_incomplete",
              "Some steps still need an answer",
              undefined,
              {},
              missing.map((step) => ({ path: step, message: "needs an answer" })),
            );
          }
          const final = answers as OnboardingAnswers;
          // Everything below is one transaction: the shop becomes active only if all of it worked.
          await privacyRepo.upsertSettings(q, shop.id, userId, final.retention);
          // The answers that have a real home now (phase 11): order mode and limit, delivery, AI provider, notifications, languages.
          await applyOnboardingAnswers(settingsRepo, q, shop.id, userId, final);
          await repo.recordTermsAcceptance(q, shop.id, userId, LEGAL_TEXT_VERSIONS);
          await repo.markComplete(q, shop.id, userId, final as unknown as Record<string, unknown>);
          const language = final.languages.customer_languages[0] as string;
          await repo.finishShop(q, shop.id, language, final.currency.currency);
          await writeAudit(q, {
            shopId: shop.id,
            actor: { type: "user", id: userId },
            action: "onboarding.complete",
            entityType: "shop",
            entityId: shop.id,
            after: { answers: final, text_versions: LEGAL_TEXT_VERSIONS },
            ...(requestId ? { requestId } : {}),
          });
          const done = await repo.load(q, shop.id);
          return buildState(done, { ...shop, status: "active" });
        });
      } catch (err) {
        if (err instanceof OnboardingFrozenError) throw completed();
        throw err;
      }
    },
  };
}
