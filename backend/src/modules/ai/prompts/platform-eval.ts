import { z } from "zod";
import type { TxRunner } from "../../../db/pool.js";
import type { AiGateway } from "../gateway/gateway.js";
import type { EvalTask } from "./eval-sets.js";
import { evalSetHash, evaluateVersion } from "./evaluation.js";
import type { AskFn, EvalPorts } from "./evaluation.js";

/**
 * Phase 266: evaluates one SHARED (platform) prompt. The questions are asked under the platform Company AI identity, so they use the platform
 * budget and kill switch. The route of the task must therefore list `company_assistant` in `allowed_kinds`, or the run ends as `error`.
 * Not atomic across a crash: a run left `pending` stays; staff take the version back to draft and send it again.
 */
export interface PlatformEvalDeps {
  tx: Pick<TxRunner, "inJobTx">;
  gateway: Pick<AiGateway, "call">;
  tasks: (task: string) => EvalTask | undefined;
  agentId: () => Promise<string | null>;
  aiDisabled: boolean;
}

const waiting = z.object({ id: z.string().uuid(), task: z.string(), content: z.string(), output_schema_key: z.string() }).nullable();

export async function runPlatformEval(deps: PlatformEvalDeps): Promise<Record<string, number>> {
  if (deps.aiDisabled) return { skipped: 1 };
  const next = await deps.tx.inJobTx(null, async (q) => {
    const { rows } = await q.query<{ v: unknown }>("select private.worker_prompt_eval_next() as v");
    return waiting.parse(rows[0]?.v ?? null);
  });
  if (!next) return { evaluated: 0 };

  const ports: EvalPorts = {
    start: async (p) => {
      const { rows } = await deps.tx.inJobTx(null, (q) =>
        q.query<{ id: string | null }>("select private.worker_prompt_eval_start($1, $2, $3, $4) as id", [p.versionId, p.setKey, p.setHash, p.thresholdMilli]),
      );
      const id = rows[0]?.id;
      if (!id) throw new Error("the version is no longer waiting");
      return id;
    },
    finish: async ({ runId, result: r }) => {
      await deps.tx.inJobTx(null, (q) =>
        q.query("select private.worker_prompt_eval_finish($1, $2, $3, $4, $5, $6)", [runId, r.outcome, r.casesTotal, r.casesPassed, r.scoreMilli, r.errorReason]),
      );
    },
  };
  // A run that could not start still has to say why, or the version would be picked again every minute.
  const refuse = async (key: string, hash: string, threshold: number, reason: string) => {
    const runId = await ports.start({ shopId: "", versionId: next.id, setKey: key, setHash: hash, thresholdMilli: threshold });
    await ports.finish({ shopId: "", runId, result: { outcome: "error", casesTotal: 0, casesPassed: 0, scoreMilli: 0, errorReason: reason } });
    return { evaluated: 0, refused: 1 };
  };

  const task = deps.tasks(next.task);
  if (!task) return refuse("none", "0".repeat(64), 1000, "no_evaluation_set");
  const hash = evalSetHash(task.set);
  if (next.output_schema_key !== task.set.output.key) return refuse(task.set.key, hash, task.set.thresholdMilli, "schema_mismatch");
  const agentId = await deps.agentId();
  if (!agentId) return refuse(task.set.key, hash, task.set.thresholdMilli, "no_agent");

  const out = task.set.output;
  const ask: AskFn = async ({ system, user }) => {
    const r = await deps.gateway.call({
      ctx: { scope: "platform", agentKind: "company_assistant", agentId, shopId: null, correlationId: `platform_eval:${next.id}` },
      route: task.route, kind: "structured", system, user, schema: out.jsonSchema, schemaName: out.schemaName, maxOutputTokens: task.maxOutputTokens, validator: out.validator,
    });
    if (r.ok) return { ok: true, data: r.data };
    return r.status === "bad_output" ? { ok: false, stop: false, reason: r.reason } : { ok: false, stop: true, reason: r.status };
  };
  await evaluateVersion({ ports, ask }, { id: next.id, shopId: "", content: next.content }, task.set);
  return { evaluated: 1 };
}
