import type { FeatureFlagsService } from "../../feature-flags/service.js";
import { z } from "zod";
import { AGENT_KINDS } from "@chatdukan/shared";
import type { TxRunner } from "../../../db/pool.js";
import { isAiBlocked } from "../kill-switch.js";
import { PROVIDER_KEYS } from "../provider/index.js";
import { getActivePrompts } from "../prompts/sql-ports.js";
import type {
  AudioRouteRow,
  BudgetAnswer,
  GatewayPorts,
  ModelPrice,
  RateAnswer,
  RouteRow,
  RunLimits,
  RunRecord,
} from "./types.js";

/**
 * The real ports of the gateway (phase 24B): SQL behind the `GatewayPorts` interface. Every call runs in its own short job transaction
 * (never around a provider call, brief rule), with the shop of the call in `app.shop_id` so the policies of the tables apply.
 * Routes and prices are platform data (no grants to the backend roles) and are read only through two definer functions.
 */
const target = z.object({ provider: z.enum(PROVIDER_KEYS), model: z.string().min(1).max(100) });
const routeAnswer = z.object({
  primary: target,
  fallback: target.nullable(),
  allowed_kinds: z.array(z.enum(AGENT_KINDS)),
  needs_vision: z.boolean(),
});
const priceAnswer = z.object({
  input_per_million_micro: z.number().int().nonnegative(),
  output_per_million_micro: z.number().int().nonnegative(),
  audio_per_minute_micro: z.number().int().nonnegative().nullable().optional(),
  currency: z.string().length(3),
});
const audioRouteAnswer = z.object({
  primary: target,
  fallback: target.nullable(),
  allowed_kinds: z.array(z.enum(AGENT_KINDS)),
});
const bigNum = z
  .union([z.number(), z.string()])
  .nullable()
  .transform((v) => (v === null ? null : Number(v)))
  .refine((v) => v === null || Number.isSafeInteger(v), "not a safe integer");
const limitsRow = z.object({ max_run: bigNum, remaining: bigNum });
const countRow = z.object({
  shop_calls: bigNum,
  conversation_calls: bigNum,
  recent_refusals: bigNum,
});
const budgetAnswer = z.object({ allowed: z.boolean(), currency: z.string().length(3).nullable() });
/** Phase 93: the answer of `private.ai_platform_limits`. The whole answer is null when the agent is not the platform Company AI. */
const platformLimitsAnswer = z.object({ max_run: bigNum, remaining: bigNum });

/** Phase 33-2B-1: the default limits on how often AI calls may be made (see `config.ts`). */
export interface CallRates {
  shopPerMinute: number;
  conversationPerHour: number;
  pauseAfterRefusals: number;
}
export const DEFAULT_CALL_RATES: CallRates = {
  shopPerMinute: 120,
  conversationPerHour: 40,
  pauseAfterRefusals: 50,
};
/** Phase 33-2B-2: the reason text of the automatic pause. The merchant sees it next to the switch (33-1 screens). */
export const AUTO_PAUSE_REASON =
  "auto_pause: the AI call rate limit refused this agent many times in 10 minutes";

/** The part of the flags service the gateway needs (a test can pass a tiny stand-in). */
export type GatewayFlags = Pick<FeatureFlagsService, "isEnabled">;

/**
 * Phase 147: the AI feature flags, asked before the kill switches. Only the merchant assistant (flag `ai.merchant_assistant.enabled`, global or for the shop) and the
 * company assistant (flag `ai.company_assistant.enabled`) are covered; the customer chat agent is not (its own switches are the kill switches and the agent status).
 * Any error reading the flags means BLOCKED, like every other doubt in the gateway.
 */
async function blockedByFlag(
  flags: GatewayFlags | undefined,
  ctx: { agentKind: string; shopId: string | null },
): Promise<boolean> {
  if (!flags) return false;
  if (ctx.agentKind === "company_assistant")
    return !(await flags.isEnabled("ai.company_assistant.enabled"));
  if (ctx.agentKind === "merchant_assistant")
    return !(await flags.isEnabled("ai.merchant_assistant.enabled", { shopId: ctx.shopId }));
  return false;
}

export function pgGatewayPorts(deps: {
  tx: TxRunner;
  disabledScopes: readonly string[];
  rates?: CallRates;
  now?: () => number;
  flags?: GatewayFlags;
}): GatewayPorts {
  const { tx } = deps;
  const rates = deps.rates ?? DEFAULT_CALL_RATES;
  return {
    isBlocked: async (ctx) =>
      (await blockedByFlag(deps.flags, ctx)) ||
      tx.inJobTx(ctx.shopId, (q) =>
        isAiBlocked(q, deps.disabledScopes, {
          scope: ctx.scope,
          shopId: ctx.shopId,
          agentKind: ctx.agentKind,
        }),
      ),

    async budget(ctx): Promise<BudgetAnswer> {
      if (ctx.scope === "platform") {
        // Phase 93. One short transaction, no shop. Allowed only when the platform budget check allows it AND the agent id is the platform
        // Company AI (`ai_platform_limits` answers null for any other id, so a call that could not be written to `platform_ai_runs` is never made).
        try {
          const { rows } = await tx.inJobTx(null, (q) =>
            q.query<{ b: unknown; l: unknown }>(
              "select private.ai_platform_budget_check($1) as b, private.ai_platform_limits($2) as l",
              [ctx.agentKind, ctx.agentId],
            ),
          );
          const b = budgetAnswer.safeParse(rows[0]?.b);
          if (!b.success || !b.data.allowed || rows[0]?.l === null || rows[0]?.l === undefined)
            return { allowed: false, currency: null };
          return b.data;
        } catch {
          return { allowed: false, currency: null };
        }
      }
      if (ctx.scope !== "shop" || !ctx.shopId) return { allowed: false, currency: null };
      try {
        const shopId = ctx.shopId;
        const { rows } = await tx.inJobTx(shopId, (q) =>
          q.query<{ b: unknown }>("select private.ai_budget_check($1, $2) as b", [
            shopId,
            ctx.agentKind,
          ]),
        );
        const parsed = budgetAnswer.safeParse(rows[0]?.b);
        return parsed.success ? parsed.data : { allowed: false, currency: null };
      } catch {
        return { allowed: false, currency: null };
      }
    },

    async rate(ctx): Promise<RateAnswer> {
      // Phase 33-2B-1. Counts the calls that really went out (answered or failed at the provider), not the refusals. Any doubt throws: the gateway then refuses.
      if (ctx.scope !== "shop" || !ctx.shopId) throw new Error("rate needs a shop");
      const shopId = ctx.shopId;
      const { rows } = await tx.inJobTx(shopId, (q) =>
        q.query(
          `select (select count(*) from public.ai_runs r
                    where r.shop_id = $1 and r.created_at >= now() - interval '1 minute' and r.status in ('ok', 'provider_failed', 'bad_output')) as shop_calls,
                  case when $2::uuid is null then 0 else
                  (select count(*) from public.ai_runs r
                    where r.shop_id = $1 and r.conversation_id = $2::uuid and r.created_at >= now() - interval '1 hour' and r.status in ('ok', 'provider_failed', 'bad_output'))
                  end as conversation_calls,
                  (select count(*) from public.ai_runs r
                    where r.shop_id = $1 and r.created_at >= now() - interval '10 minutes' and r.status = 'over_budget' and r.error_reason in ('shop_rate', 'conversation_rate')) as recent_refusals`,
          [shopId, ctx.conversationId ?? null],
        ),
      );
      const p = countRow.parse(rows[0]);
      if (p.shop_calls === null || p.conversation_calls === null || p.recent_refusals === null)
        throw new Error("rate answer without numbers");
      // 0 turns the automatic pause off. The refusals are counted before this one is written, so "reaches the number" pauses on the next refusal.
      const pause = rates.pauseAfterRefusals > 0 && p.recent_refusals >= rates.pauseAfterRefusals;
      if (p.shop_calls >= rates.shopPerMinute)
        return { allowed: false, reason: "shop_rate", pause };
      if (p.conversation_calls >= rates.conversationPerHour)
        return { allowed: false, reason: "conversation_rate", pause };
      return { allowed: true, reason: null };
    },

    async limits(ctx): Promise<RunLimits> {
      if (ctx.scope === "platform") {
        // Phase 93. The platform budget rows are read through one definer function (no grant on the table). Null means the agent is not the platform
        // Company AI: that throws, and a throw refuses the call (fail closed), as for a shop.
        const { rows } = await tx.inJobTx(null, (q) =>
          q.query<{ l: unknown }>("select private.ai_platform_limits($1) as l", [ctx.agentId]),
        );
        const raw = rows[0]?.l;
        if (raw === null || raw === undefined) throw new Error("platform limits refused");
        const p = platformLimitsAnswer.parse(raw);
        return { maxRunMicros: p.max_run, remainingMicros: p.remaining };
      }
      // Phase 33-2A. Reads the budget rows of this shop and agent kind and what this period already spent (same periods as `private.ai_budget_check`).
      // Any doubt throws: the gateway then refuses the call.
      if (ctx.scope !== "shop" || !ctx.shopId) throw new Error("limits need a shop");
      const shopId = ctx.shopId;
      const { rows } = await tx.inJobTx(shopId, (q) =>
        q.query(
          `select min(b.max_run_micros) as max_run, min(b.limit_micros - sp.spent) as remaining
             from public.ai_budgets b
            cross join lateral (
              select coalesce(sum(r.cost_micro), 0) as spent from public.ai_runs r
               where r.shop_id = b.shop_id and r.agent_kind = b.agent_kind
                 and r.created_at >= case b.period when 'day' then date_trunc('day', now() at time zone 'utc') at time zone 'utc'
                                                   else date_trunc('month', now() at time zone 'utc') at time zone 'utc' end
            ) sp
            where b.scope_type = 'shop' and b.shop_id = $1 and b.agent_kind = $2`,
          [shopId, ctx.agentKind],
        ),
      );
      const p = limitsRow.parse(rows[0]);
      return {
        maxRunMicros: p.max_run,
        remainingMicros: p.remaining === null ? null : Math.max(0, p.remaining),
      };
    },

    async getRoute(name): Promise<RouteRow | null> {
      const { rows } = await tx.inJobTx(null, (q) =>
        q.query<{ r: unknown }>("select private.ai_get_route($1) as r", [name]),
      );
      const raw = rows[0]?.r;
      if (raw === null || raw === undefined) return null;
      const p = routeAnswer.safeParse(raw);
      if (!p.success) return null;
      return {
        primary: p.data.primary,
        fallback: p.data.fallback,
        allowedKinds: p.data.allowed_kinds,
        needsVision: p.data.needs_vision,
      };
    },

    async getPrice(provider, model): Promise<ModelPrice | null> {
      const { rows } = await tx.inJobTx(null, (q) =>
        q.query<{ p: unknown }>("select private.ai_get_price($1, $2) as p", [provider, model]),
      );
      const raw = rows[0]?.p;
      if (raw === null || raw === undefined) return null;
      const p = priceAnswer.safeParse(raw);
      if (!p.success) return null;
      return {
        inputPerMillionMicro: p.data.input_per_million_micro,
        outputPerMillionMicro: p.data.output_per_million_micro,
        currency: p.data.currency,
        ...(p.data.audio_per_minute_micro === null || p.data.audio_per_minute_micro === undefined
          ? {}
          : { audioPerMinuteMicro: p.data.audio_per_minute_micro }),
      };
    },

    async getAudioRoute(name): Promise<AudioRouteRow | null> {
      const { rows } = await tx.inJobTx(null, (q) =>
        q.query<{ r: unknown }>("select private.ai_get_audio_route($1) as r", [name]),
      );
      const raw = rows[0]?.r;
      if (raw === null || raw === undefined) return null;
      const p = audioRouteAnswer.safeParse(raw);
      if (!p.success) return null;
      return {
        primary: p.data.primary,
        fallback: p.data.fallback,
        allowedKinds: p.data.allowed_kinds,
      };
    },

    getActivePrompts: (query) => getActivePrompts(tx, query),

    async pause(ctx): Promise<void> {
      // Phase 33-2B-2: the automatic pause. A background job (actor `system`) may only turn a switch ON (guard trigger of migration 6),
      // and only a switch that is released or missing is touched: a switch a human set keeps its own reason.
      if (ctx.scope !== "shop" || !ctx.shopId) throw new Error("pause needs a shop");
      const shopId = ctx.shopId;
      await tx.inJobTx(shopId, (q) =>
        q.query(
          `insert into public.ai_kill_switches (scope_type, shop_id, target, agent_kind, tool_key, state, reason, set_by)
           values ('shop', $1, null, $2, null, 'blocked', $3, null)
           on conflict (scope_type, coalesce(shop_id, '00000000-0000-0000-0000-000000000000'::uuid), coalesce(target, ''), coalesce(agent_kind, ''), coalesce(tool_key, ''))
           do update set state = 'blocked', reason = excluded.reason, set_by = null, set_at = now()
           where public.ai_kill_switches.state = 'released'`,
          [shopId, ctx.agentKind, AUTO_PAUSE_REASON],
        ),
      );
    },

    async recordRun(r: RunRecord): Promise<void> {
      // Codes and numbers only: no prompt, no answer, no provider text.
      if (r.scope === "platform") {
        // Phase 93: a platform call goes to its own closed table through the one worker-only function (migrations 41 and 42). It has no shop,
        // no conversation, no prompt version columns and no audio. The database refuses any agent that is not the platform Company AI.
        if (r.shopId !== null) throw new Error("platform run with a shop");
        await tx.inJobTx(null, (q) =>
          q.query(
            "select private.record_platform_ai_run($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)",
            [
              r.correlationId.slice(0, 100),
              r.agentId,
              r.route.slice(0, 64),
              r.status,
              r.provider,
              r.model,
              r.routeUsed,
              r.attempts,
              r.inputTokens,
              r.outputTokens,
              r.costMicro,
              r.currency,
              r.durationMs,
              r.errorReason === null ? null : r.errorReason.slice(0, 64),
            ],
          ),
        );
        return;
      }
      if (!r.shopId) throw new Error("ai run without a shop");
      const shopId = r.shopId;
      await tx.inJobTx(shopId, (q) =>
        q.query(
          `insert into public.ai_runs (correlation_id, agent_kind, agent_id, shop_id, route, status, provider, model, route_used, attempts,
             input_tokens, output_tokens, cost_micro, currency, duration_ms, error_reason, shared_prompt_id, shop_prompt_id, is_repair, audio_seconds, conversation_id)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21)`,
          [
            r.correlationId,
            r.agentKind,
            r.agentId,
            shopId,
            r.route.slice(0, 64),
            r.status,
            r.provider,
            r.model,
            r.routeUsed,
            r.attempts,
            r.inputTokens,
            r.outputTokens,
            r.costMicro,
            r.currency,
            r.durationMs,
            r.errorReason,
            r.sharedPromptId,
            r.shopPromptId,
            r.isRepair,
            r.audioSeconds ?? 0,
            r.conversationId ?? null,
          ],
        ),
      );
    },

    now: deps.now ?? (() => Date.now()),
  };
}
