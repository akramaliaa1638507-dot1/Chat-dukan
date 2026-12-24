import { PermanentJobError } from "../../../jobs/errors.js";
import type { OutboxHandler } from "../../../jobs/registry.js";
import type { AiGateway } from "../gateway/gateway.js";
import type { EvalTask } from "./eval-sets.js";
import { evalSetHash, evaluateVersion } from "./evaluation.js";
import type { AskFn, EvalPorts } from "./evaluation.js";
import type { PromptsRepo } from "./repo.js";

/** The outbox event written when a draft is sent to evaluation. Ids only: the text is read from the version inside the shop's transaction. */
export const PROMPT_EVAL_EVENT = "ai.prompt_eval";

/**
 * Evaluates one prompt version of a shop (phase 25C). Order and why:
 *  1. read (transaction): the version. Gone, or no longer `evaluating` (already judged, edited back): nothing to do (safe to run twice);
 *  2. the checks that need no model call: a set must exist for the task and the version must name the answer format of that set, and the
 *     shop must have its agent row (the gateway needs an identity). A failure is written as a finished run of outcome `error` with a short code,
 *     so the merchant can see why;
 *  3. the questions go through the gateway with the CANDIDATE text as the system text (the version is not active yet, so `callPrompt` is not
 *     used). Kill switch, budget and route apply as for any call; a refusal ends the run as `error`, an invalid answer fails only that case;
 *  4. the one result is written (`evaluateVersion`). No database transaction is open during a model call.
 * Known gap (brief item 275): if the worker dies after the run is started and before it is finished, the run stays `pending` and the
 * version stays `evaluating`; the merchant takes it back to draft and sends it again.
 */
export function createPromptEvalHandler(deps: {
  repo: PromptsRepo;
  ports: EvalPorts;
  gateway: AiGateway;
  tasks: (task: string) => EvalTask | undefined;
}): OutboxHandler {
  const { repo, ports, gateway } = deps;
  return async (ctx) => {
    const versionId = ctx.event.payload["versionId"];
    if (typeof versionId !== "string" || versionId.length === 0)
      throw new PermanentJobError("ai.prompt_eval event without a version id");

    const version = await ctx.inTx((q) => repo.get(q, ctx.shopId, versionId));
    if (!version || version.status !== "evaluating") return;
    const target = { id: version.id, shopId: ctx.shopId, content: version.content };

    const task = deps.tasks(version.task);
    if (!task) throw new PermanentJobError("no evaluation set for this task");
    const agentId = await ctx.inTx((q) => repo.agentOf(q, ctx.shopId, version.agent_kind));

    const refuseRun = async (reason: string): Promise<void> => {
      // A finished run with no cases: the merchant sees the reason and can fix the cause.
      const runId = await ports.start({
        shopId: ctx.shopId,
        versionId: version.id,
        setKey: task.set.key,
        setHash: evalSetHash(task.set),
        thresholdMilli: task.set.thresholdMilli,
      });
      await ports.finish({
        shopId: ctx.shopId,
        runId,
        result: {
          outcome: "error",
          casesTotal: 0,
          casesPassed: 0,
          scoreMilli: 0,
          errorReason: reason,
        },
      });
    };
    if (version.output_schema_key !== task.set.output.key) return refuseRun("schema_mismatch");
    if (!agentId) return refuseRun("no_agent");

    const out = task.set.output;
    const ask: AskFn = async ({ system, user }) => {
      const r = await gateway.call({
        ctx: {
          scope: "shop",
          agentKind: version.agent_kind,
          agentId,
          shopId: ctx.shopId,
          correlationId: `prompt_eval:${version.id}`,
        },
        route: task.route,
        kind: "structured",
        system,
        user,
        schema: out.jsonSchema,
        schemaName: out.schemaName,
        maxOutputTokens: task.maxOutputTokens,
        validator: out.validator,
      });
      if (r.ok) return { ok: true, data: r.data };
      // An invalid answer fails that one case; anything else (kill switch, budget, no route, provider down) ends the run.
      return r.status === "bad_output"
        ? { ok: false, stop: false, reason: r.reason }
        : { ok: false, stop: true, reason: r.status };
    };

    await evaluateVersion({ ports, ask }, target, task.set);
  };
}
