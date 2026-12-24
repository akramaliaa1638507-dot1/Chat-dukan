import type { ZodType } from "zod";
import { AiProviderError, callWithFallback, AiRouteError } from "../provider/index.js";
import type { JsonSchema, RouteCallDeps } from "../provider/index.js";
import { composeSystemText, withRepairNote } from "../prompts/compose.js";
import {
  AUDIO_MAX_BYTES,
  computeAudioCostMicro,
  computeCostMicro,
  estimateAudioSeconds,
  estimateCallCostMicro,
  estimateInputTokens,
} from "./cost.js";
import type {
  AiCallContext,
  AiCallInput,
  GatewayOutcome,
  GatewayPorts,
  ModelPrice,
  PromptCallInput,
  RunRecord,
  RunStatus,
  TranscribeCallInput,
  TranscribeOutcome,
} from "./types.js";

export interface AiGateway {
  call<T>(input: AiCallInput<T>): Promise<GatewayOutcome<T>>;
  /**
   * Phase 25B: a call whose system text is the ACTIVE prompt version (shared prompt first, the shop's own one after it). An answer that
   * fails our validation gets ONE repair attempt (docs/05 section 3.1); a second failure is returned as `bad_output` for the caller's
   * safe fallback. The repair attempt is a full call: its own budget check and its own run row.
   */
  callPrompt<T>(input: PromptCallInput<T>): Promise<GatewayOutcome<T>>;
  /**
   * Phase 31A: speech to text. Same order of checks as every call (identity, kill switch, budget, route, who may use it, price BEFORE the
   * call, provider with retry and one fallback, cost, ONE run row). The audio and the transcript are never written to the run row.
   * The cost is an ESTIMATE from the file size (`estimateAudioSeconds`).
   */
  transcribe(input: TranscribeCallInput): Promise<TranscribeOutcome>;
}

/** Phase 93: the currency of the platform budget (decision of phase 92, item 413). A platform call whose model price is in another currency is refused before any money is spent. */
const PLATFORM_CURRENCY = "USD";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Spec<T> {
  system: string;
  schema: JsonSchema;
  schemaName: string;
  validator: ZodType<T>;
}

/**
 * Order (docs/05 section 3.1): identity and scope shape, kill switch (fail closed), budget (fail closed), prompt version (prompt calls only,
 * fail closed), route, who may use the route, prices (before any money is spent), provider call with fallback, our own validation, cost, ONE run row.
 * A run row is written for every outcome after the identity check, including refusals, and holds codes, numbers and prompt version ids only.
 * An identity that is not valid cannot be written to ai_runs (no shop, no agent), so it is refused without a row.
 */
export function createAiGateway(ports: GatewayPorts, route: RouteCallDeps): AiGateway {
  /**
   * Phase 33-2B-1: the call rate check, right after the budget. Too many calls from the shop in a minute (`shop_rate`) or from one conversation
   * in an hour (`conversation_rate`) refuses the call; a failing read refuses it too (`rate_unavailable`). Without the port nothing is checked.
   */
  async function rateRefusal(ctx: AiCallContext): Promise<string | null> {
    if (!ports.rate) return null;
    // Phase 93: the call rate is per shop and per conversation. A platform call has neither; its bound is the platform budget and the job that makes it.
    if (ctx.scope === "platform") return null;
    try {
      const a = await ports.rate(ctx);
      if (a.allowed) return null;
      if (a.pause && ports.pause) {
        try {
          await ports.pause(ctx);
        } catch {
          /* the call is refused anyway; the next refusal tries again */
        }
      }
      return a.reason ?? "rate_limit";
    } catch {
      return "rate_unavailable";
    }
  }

  /**
   * Phase 33-2A: the estimate check, after the prices are known and before any provider call. A call whose WORST CASE cost is above
   * the per call limit (`run_limit`) or above what is left of the budget (`budget_estimate`) is not started. A limits read that fails
   * refuses the call (`limits_unavailable`). Returns the reason, or null when the call may go on. Without the port nothing is checked.
   */
  async function estimateRefusal(
    ctx: AiCallContext,
    estimate: () => number,
  ): Promise<string | null> {
    if (!ports.limits) return null;
    let worst: number;
    try {
      worst = estimate();
    } catch {
      return "estimate_failed";
    }
    let limits;
    try {
      limits = await ports.limits(ctx);
    } catch {
      return "limits_unavailable";
    }
    if (limits.maxRunMicros !== null && worst > limits.maxRunMicros) return "run_limit";
    if (limits.remainingMicros !== null && worst > limits.remainingMicros) return "budget_estimate";
    return null;
  }

  async function run<T>(
    input: AiCallInput<T> | PromptCallInput<T>,
    isRepair: boolean,
  ): Promise<GatewayOutcome<T>> {
    const started = ports.now();
    const { ctx } = input;
    const base: RunRecord = {
      correlationId: ctx.correlationId,
      conversationId: ctx.conversationId ?? null,
      scope: ctx.scope,
      agentKind: ctx.agentKind,
      agentId: ctx.agentId,
      shopId: ctx.shopId,
      route: input.route,
      status: "blocked",
      provider: null,
      model: null,
      routeUsed: null,
      attempts: 0,
      inputTokens: 0,
      outputTokens: 0,
      costMicro: 0,
      currency: null,
      durationMs: 0,
      errorReason: null,
      sharedPromptId: null,
      shopPromptId: null,
      isRepair,
    };
    const finish = async <R extends GatewayOutcome<T>>(
      rec: Partial<RunRecord> & { status: RunStatus },
      out: R,
    ): Promise<R> => {
      try {
        await ports.recordRun({ ...base, ...rec, durationMs: Math.max(0, ports.now() - started) });
      } catch {
        /* the answer to the caller does not depend on the log */
      }
      return out;
    };
    const refuse = (status: Exclude<RunStatus, "ok">, reason: string) =>
      finish({ status, errorReason: reason }, { ok: false, status, reason } as GatewayOutcome<T> & {
        ok: false;
      });

    // 1. Identity and scope shape. Data minimization (docs/05 3.1 item 5): a shop call carries exactly one shop, a platform call none.
    if (!ctx.correlationId || !UUID.test(ctx.agentId ?? ""))
      return { ok: false, status: "scope_denied", reason: "missing_identity" };
    if (ctx.scope === "shop" ? !ctx.shopId || !UUID.test(ctx.shopId) : ctx.shopId !== null)
      return { ok: false, status: "scope_denied", reason: "scope_shape" };
    // Phase 93: the platform path. Only the platform Company AI is platform scope, and it is never shop scope (a forged kind is refused here, before any lookup).
    // The same checks as a shop call then run in the same order; the ports answer for the platform (kill switch, platform budget, platform run table, USD only).
    if ((ctx.scope === "platform") !== (ctx.agentKind === "company_assistant"))
      return { ok: false, status: "scope_denied", reason: "scope_shape" };
    if (input.kind === "image" ? !input.image : Boolean(input.image))
      return refuse("no_route", "image_mismatch");

    // 2. Kill switch. Any error means blocked.
    let blocked = true;
    try {
      blocked = await ports.isBlocked(ctx);
    } catch {
      blocked = true;
    }
    if (blocked) return refuse("blocked", "kill_switch");

    // 3. Budget. Any error, or no budget at all, means refused.
    let budget: { allowed: boolean; currency: string | null } = { allowed: false, currency: null };
    try {
      budget = await ports.budget(ctx);
    } catch {
      budget = { allowed: false, currency: null };
    }
    if (!budget.allowed || !budget.currency) return refuse("over_budget", "budget");
    if (ctx.scope === "platform" && budget.currency !== PLATFORM_CURRENCY)
      return refuse("over_budget", "platform_currency");

    // 3a. The call rate (phase 33-2B-1): per shop and per conversation.
    const rateStop = await rateRefusal(ctx);
    if (rateStop) return refuse("over_budget", rateStop);

    // 3b. The prompt version (prompt calls only). No shared prompt, a lookup problem, or a prompt that names another answer format means no call.
    let spec: Spec<T>;
    if ("task" in input) {
      let active = null;
      try {
        active = await ports.getActivePrompts({
          shopId: ctx.shopId,
          task: input.task,
          agentKind: ctx.agentKind,
        });
      } catch {
        active = null;
      }
      if (!active) return refuse("no_prompt", "prompt_lookup");
      if (!active.shared) return refuse("no_prompt", "no_shared_prompt");
      base.sharedPromptId = active.shared.id;
      base.shopPromptId = active.shop?.id ?? null;
      if (
        active.shared.outputSchemaKey !== input.output.key ||
        (active.shop && active.shop.outputSchemaKey !== input.output.key)
      ) {
        return refuse("no_prompt", "schema_mismatch");
      }
      spec = {
        system: composeSystemText(active.shared, active.shop),
        schema: input.output.jsonSchema,
        schemaName: input.output.schemaName,
        validator: input.output.validator,
      };
    } else {
      spec = {
        system: input.system,
        schema: input.schema,
        schemaName: input.schemaName,
        validator: input.validator,
      };
    }

    // 4. Route and who may use it.
    const row = await ports.getRoute(input.route).catch(() => null);
    if (!row) return refuse("no_route", "no_route");
    if (!row.allowedKinds.includes(ctx.agentKind))
      return refuse("scope_denied", "kind_not_allowed");
    if (input.kind === "image" && !row.needsVision)
      return refuse("no_route", "route_without_vision");

    // 5. Prices, BEFORE the call: no price or a price in another currency than the budget means no call. A fallback without a usable price is dropped.
    const usable = (p: ModelPrice | null): p is ModelPrice =>
      p !== null && p.currency === budget.currency;
    const primaryPrice = await ports
      .getPrice(row.primary.provider, row.primary.model)
      .catch(() => null);
    if (!usable(primaryPrice))
      return refuse("no_route", primaryPrice === null ? "no_price" : "currency_mismatch");
    let fallback = row.fallback;
    let fallbackPrice: ModelPrice | null = null;
    if (fallback) {
      fallbackPrice = await ports.getPrice(fallback.provider, fallback.model).catch(() => null);
      if (!usable(fallbackPrice)) {
        fallback = null;
        fallbackPrice = null;
      }
    }

    // 5b. The estimate check (phase 33-2A): the worst case of this call against the per call limit and what is left of the budget.
    const tokensIn = estimateInputTokens([spec.system, input.user], input.kind === "image");
    const tooBig = await estimateRefusal(ctx, () =>
      Math.max(
        ...[primaryPrice, fallbackPrice]
          .filter((p): p is ModelPrice => p !== null)
          .map((p) => estimateCallCostMicro(tokensIn, input.maxOutputTokens, p)),
      ),
    );
    if (tooBig) return refuse("over_budget", tooBig);

    // 6. The call, with retry and one fallback (provider layer).
    let result;
    try {
      result = await callWithFallback(
        route,
        { primary: row.primary, fallback },
        (adapter, model) => {
          const req = {
            model,
            system: spec.system,
            user: input.user,
            schema: spec.schema,
            schemaName: spec.schemaName,
            maxOutputTokens: input.maxOutputTokens,
          };
          return input.kind === "image" && input.image
            ? adapter.describeImage({ ...req, image: input.image })
            : adapter.extractStructured(req);
        },
      );
    } catch (err) {
      const reason =
        err instanceof AiRouteError
          ? `${err.primary.reason}${err.fallback ? `+${err.fallback.reason}` : ""}`.slice(0, 64)
          : err instanceof AiProviderError
            ? err.reason
            : "unexpected";
      return finish(
        {
          status: "provider_failed",
          errorReason: reason,
          attempts: err instanceof AiRouteError ? err.attempts : 0,
        },
        { ok: false, status: "provider_failed", reason },
      );
    }

    // 7. Cost from the price of the target that answered. Odd token numbers from a provider are refused, not guessed.
    const { result: r, target, routeUsed, attempts } = result;
    const price = routeUsed === "primary" ? primaryPrice : fallbackPrice;
    const tokensOk =
      Number.isSafeInteger(r.usage.input_tokens) &&
      Number.isSafeInteger(r.usage.output_tokens) &&
      r.usage.input_tokens >= 0 &&
      r.usage.output_tokens >= 0;
    let costMicro = 0;
    if (price && tokensOk) {
      try {
        costMicro = computeCostMicro(r.usage, price);
      } catch {
        /* handled below */ costMicro = -1;
      }
    } else costMicro = -1;
    if (costMicro < 0) {
      return finish(
        {
          status: "provider_failed",
          provider: target.provider,
          model: target.model,
          routeUsed,
          attempts,
          errorReason: "bad_usage",
        },
        { ok: false, status: "provider_failed", reason: "bad_usage" },
      );
    }
    const common = {
      provider: target.provider,
      model: target.model,
      routeUsed,
      attempts,
      inputTokens: r.usage.input_tokens,
      outputTokens: r.usage.output_tokens,
      costMicro,
      currency: price?.currency ?? null,
    };

    // 8. Our own validation of the provider's JSON. The run row never holds the data.
    const parsed = spec.validator.safeParse(r.data);
    if (!parsed.success)
      return finish(
        { ...common, status: "bad_output", errorReason: "validation" },
        { ok: false, status: "bad_output", reason: "validation" },
      );
    return finish(
      { ...common, status: "ok" },
      {
        ok: true,
        data: parsed.data,
        usage: r.usage,
        costMicro,
        provider: target.provider,
        model: target.model,
        routeUsed,
      },
    );
  }

  async function transcribe(input: TranscribeCallInput): Promise<TranscribeOutcome> {
    const started = ports.now();
    const { ctx } = input;
    const base: RunRecord = {
      correlationId: ctx.correlationId,
      conversationId: ctx.conversationId ?? null,
      scope: ctx.scope,
      agentKind: ctx.agentKind,
      agentId: ctx.agentId,
      shopId: ctx.shopId,
      route: input.route,
      status: "blocked",
      provider: null,
      model: null,
      routeUsed: null,
      attempts: 0,
      inputTokens: 0,
      outputTokens: 0,
      costMicro: 0,
      currency: null,
      durationMs: 0,
      errorReason: null,
      sharedPromptId: null,
      shopPromptId: null,
      isRepair: false,
      audioSeconds: 0,
    };
    const finish = async <R extends TranscribeOutcome>(
      rec: Partial<RunRecord> & { status: RunStatus },
      out: R,
    ): Promise<R> => {
      try {
        await ports.recordRun({ ...base, ...rec, durationMs: Math.max(0, ports.now() - started) });
      } catch {
        /* the answer to the caller does not depend on the log */
      }
      return out;
    };
    const refuse = (status: Exclude<RunStatus, "ok">, reason: string) =>
      finish({ status, errorReason: reason }, { ok: false, status, reason } as TranscribeOutcome & {
        ok: false;
      });

    // 1. Identity and scope shape (same rules as `run`).
    if (!ctx.correlationId || !UUID.test(ctx.agentId ?? ""))
      return { ok: false, status: "scope_denied", reason: "missing_identity" };
    if (ctx.scope === "shop" ? !ctx.shopId || !UUID.test(ctx.shopId) : ctx.shopId !== null)
      return { ok: false, status: "scope_denied", reason: "scope_shape" };
    // Phase 93: the platform Company AI has no voice notes to read. Speech to text stays a shop call; a forged kind is refused as a bad shape.
    if ((ctx.scope === "platform") !== (ctx.agentKind === "company_assistant"))
      return { ok: false, status: "scope_denied", reason: "scope_shape" };
    if (ctx.scope === "platform")
      return { ok: false, status: "scope_denied", reason: "platform_no_audio" };

    // 2. Kill switch, 3. budget: any error means refused.
    let blocked = true;
    try {
      blocked = await ports.isBlocked(ctx);
    } catch {
      blocked = true;
    }
    if (blocked) return refuse("blocked", "kill_switch");
    let budget: { allowed: boolean; currency: string | null } = { allowed: false, currency: null };
    try {
      budget = await ports.budget(ctx);
    } catch {
      budget = { allowed: false, currency: null };
    }
    if (!budget.allowed || !budget.currency) return refuse("over_budget", "budget");
    const rateStopAudio = await rateRefusal(ctx);
    if (rateStopAudio) return refuse("over_budget", rateStopAudio);

    // 3b. The file itself: not empty, within the size the provider takes. Nothing is sent otherwise.
    const size = input.audio.bytes.byteLength;
    if (size <= 0 || size > AUDIO_MAX_BYTES) return refuse("scope_denied", "audio_size");
    const audioSeconds = estimateAudioSeconds(size);

    // 4. Route (an audio route) and who may use it.
    const row = ports.getAudioRoute
      ? await ports.getAudioRoute(input.route).catch(() => null)
      : null;
    if (!row) return refuse("no_route", ports.getAudioRoute ? "no_route" : "no_audio_route");
    if (!row.allowedKinds.includes(ctx.agentKind))
      return refuse("scope_denied", "kind_not_allowed");

    // 5. Prices BEFORE the call: an audio price in the budget's currency, or no call. A fallback without one is dropped.
    const usable = (p: ModelPrice | null): p is ModelPrice & { audioPerMinuteMicro: number } =>
      p !== null &&
      p.currency === budget.currency &&
      typeof p.audioPerMinuteMicro === "number" &&
      Number.isSafeInteger(p.audioPerMinuteMicro) &&
      p.audioPerMinuteMicro >= 0;
    const primaryPrice = await ports
      .getPrice(row.primary.provider, row.primary.model)
      .catch(() => null);
    if (!usable(primaryPrice))
      return refuse(
        "no_route",
        primaryPrice === null
          ? "no_price"
          : primaryPrice.currency !== budget.currency
            ? "currency_mismatch"
            : "no_audio_price",
      );
    let fallback = row.fallback;
    let fallbackPrice: (ModelPrice & { audioPerMinuteMicro: number }) | null = null;
    if (fallback) {
      const fp = await ports.getPrice(fallback.provider, fallback.model).catch(() => null);
      if (usable(fp)) fallbackPrice = fp;
      else fallback = null;
    }

    // 5b. The estimate check (phase 33-2A) on the estimated length.
    const tooBigAudio = await estimateRefusal(ctx, () =>
      Math.max(
        ...[primaryPrice, fallbackPrice]
          .filter((p): p is ModelPrice & { audioPerMinuteMicro: number } => p !== null)
          .map((p) => computeAudioCostMicro(audioSeconds, p.audioPerMinuteMicro)),
      ),
    );
    if (tooBigAudio) return refuse("over_budget", tooBigAudio);

    // 6. The call, with retry and one fallback (provider layer).
    let result;
    try {
      result = await callWithFallback(route, { primary: row.primary, fallback }, (adapter, model) =>
        adapter.transcribe({
          model,
          audio: input.audio,
          ...(input.languageHint ? { languageHint: input.languageHint } : {}),
        }),
      );
    } catch (err) {
      const reason =
        err instanceof AiRouteError
          ? `${err.primary.reason}${err.fallback ? `+${err.fallback.reason}` : ""}`.slice(0, 64)
          : err instanceof AiProviderError
            ? err.reason
            : "unexpected";
      return finish(
        {
          status: "provider_failed",
          errorReason: reason,
          attempts: err instanceof AiRouteError ? err.attempts : 0,
        },
        { ok: false, status: "provider_failed", reason },
      );
    }

    // 7. Cost from the price of the target that answered, on the estimated length.
    const { result: r, target, routeUsed, attempts } = result;
    const price = routeUsed === "primary" ? primaryPrice : fallbackPrice;
    let costMicro = -1;
    if (price) {
      try {
        costMicro = computeAudioCostMicro(audioSeconds, price.audioPerMinuteMicro);
      } catch {
        costMicro = -1;
      }
    }
    if (costMicro < 0)
      return finish(
        {
          status: "provider_failed",
          provider: target.provider,
          model: target.model,
          routeUsed,
          attempts,
          errorReason: "bad_usage",
        },
        { ok: false, status: "provider_failed", reason: "bad_usage" },
      );
    const common = {
      provider: target.provider,
      model: target.model,
      routeUsed,
      attempts,
      costMicro,
      currency: price?.currency ?? null,
      audioSeconds,
    };

    // 8. The text must be a string; an empty one is a valid answer (a silent note) and the caller decides what to do with it.
    if (typeof r.text !== "string")
      return finish(
        { ...common, status: "bad_output", errorReason: "no_text" },
        { ok: false, status: "bad_output", reason: "no_text" },
      );
    return finish(
      { ...common, status: "ok" },
      {
        ok: true,
        text: r.text,
        costMicro,
        audioSeconds,
        provider: target.provider,
        model: target.model,
        routeUsed,
      },
    );
  }

  return {
    transcribe,
    call: (input) => run(input, false),
    async callPrompt<T>(input: PromptCallInput<T>): Promise<GatewayOutcome<T>> {
      const first = await run(input, false);
      // One repair attempt, only for an answer that failed validation. Nothing the provider wrote is sent back to it.
      if (first.ok || first.status !== "bad_output") return first;
      return run({ ...input, user: withRepairNote(input.user) }, true);
    },
  };
}
