import type { TxRunner } from "../../../db/pool.js";
import type { EvalPorts } from "./evaluation.js";

/**
 * The SQL behind `EvalPorts` (phase 25B). Each call is its own short job transaction of the shop (actor `system`: only the worker writes
 * evaluation runs, migration 27). The run takes the text hash from the version itself in the same statement, so a run can only be
 * started for a version of this shop, and the database trigger additionally demands that the version is in state `evaluating`.
 * Shop prompts only: shared (platform) rows are invisible to the worker (brief item 270).
 */
export function pgEvalPorts(tx: TxRunner): EvalPorts {
  return {
    async start(p) {
      const { rows } = await tx.inJobTx(p.shopId, (q) =>
        q.query<{ id: string }>(
          `insert into public.prompt_eval_runs (prompt_version_id, scope_type, shop_id, content_hash, eval_set_key, eval_set_hash, threshold_milli)
           select v.id, 'shop', v.shop_id, v.content_hash, $3, $4, $5
           from public.prompt_versions v
           where v.id = $1 and v.shop_id = $2 and v.scope_type = 'shop'
           returning id`,
          [p.versionId, p.shopId, p.setKey, p.setHash, p.thresholdMilli],
        ),
      );
      const id = rows[0]?.id;
      if (!id) throw new Error("prompt version not found in this shop");
      return id;
    },

    async finish(p) {
      const r = p.result;
      const { rowCount } = await tx.inJobTx(p.shopId, (q) =>
        q.query(
          `update public.prompt_eval_runs
              set outcome = $3, cases_total = $4, cases_passed = $5, score_milli = $6, error_reason = $7, finished_at = now()
            where id = $1 and shop_id = $2 and outcome = 'pending'`,
          [p.runId, p.shopId, r.outcome, r.casesTotal, r.casesPassed, r.scoreMilli, r.errorReason],
        ),
      );
      if (rowCount !== 1) throw new Error("evaluation run is not pending");
    },
  };
}
