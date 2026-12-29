import type { Queryable } from "../../../db/pool.js";

/** The SQL of the prompt routes and the evaluation job (phase 25C). Every statement names the shop; the policies of the table pin it again. */
export interface PromptRow {
  id: string;
  task: string;
  agent_kind: "customer_chat" | "merchant_assistant";
  version: number;
  status: "draft" | "evaluating" | "approved" | "active" | "retired";
  output_schema_key: string;
  content_hash: string;
  content: string;
  created_at: Date | string;
  approved_at: Date | string | null;
  activated_at: Date | string | null;
  retired_at: Date | string | null;
  retired_reason: string | null;
  previous_version_id: string | null;
}
export interface EvalRunRow {
  id: string;
  outcome: "pending" | "passed" | "failed" | "error";
  eval_set_key: string;
  threshold_milli: number;
  cases_total: number;
  cases_passed: number;
  score_milli: number;
  error_reason: string | null;
  created_at: Date | string;
  finished_at: Date | string | null;
}

const COLS = `id, task, agent_kind, version, status, output_schema_key, content_hash, content, created_at, approved_at, activated_at, retired_at, retired_reason, previous_version_id`;

export interface PromptsRepo {
  list(q: Queryable, shopId: string): Promise<PromptRow[]>;
  get(q: Queryable, shopId: string, id: string): Promise<PromptRow | null>;
  evalRuns(q: Queryable, shopId: string, versionId: string): Promise<EvalRunRow[]>;
  create(q: Queryable, shopId: string, b: { task: string; agentKind: string; content: string; outputSchemaKey: string }): Promise<PromptRow>;
  updateDraft(q: Queryable, shopId: string, id: string, b: { content?: string; outputSchemaKey?: string }): Promise<PromptRow | null>;
  setStatus(q: Queryable, shopId: string, id: string, status: string): Promise<PromptRow | null>;
  approve(q: Queryable, shopId: string, id: string, b: { evalRunId: string; userId: string }): Promise<PromptRow | null>;
  retire(q: Queryable, shopId: string, id: string, reason: string): Promise<PromptRow | null>;
  latestPassedRun(q: Queryable, shopId: string, versionId: string): Promise<string | null>;
  /** The agent row of the shop for a kind, for the evaluation job (it needs an identity for the gateway). */
  /** `activeOnly`: replies to customers pass true, so a switched-off agent is not used (phase 264). */
  agentOf(q: Queryable, shopId: string, kind: string, activeOnly?: boolean): Promise<string | null>;
}

export const pgPromptsRepo: PromptsRepo = {
  async list(q, shopId) {
    const { rows } = await q.query<PromptRow>(`select ${COLS} from public.prompt_versions where shop_id = $1 and scope_type = 'shop' order by task, agent_kind, version desc limit 200`, [shopId]);
    return rows;
  },
  async get(q, shopId, id) {
    const { rows } = await q.query<PromptRow>(`select ${COLS} from public.prompt_versions where id = $1 and shop_id = $2 and scope_type = 'shop'`, [id, shopId]);
    return rows[0] ?? null;
  },
  async evalRuns(q, shopId, versionId) {
    const { rows } = await q.query<EvalRunRow>(
      `select id, outcome, eval_set_key, threshold_milli, cases_total, cases_passed, score_milli, error_reason, created_at, finished_at
         from public.prompt_eval_runs where prompt_version_id = $1 and shop_id = $2 order by created_at desc limit 20`,
      [versionId, shopId],
    );
    return rows;
  },
  async create(q, shopId, b) {
    const { rows } = await q.query<PromptRow>(
      `insert into public.prompt_versions (scope_type, shop_id, task, agent_kind, content, output_schema_key)
       values ('shop', $1, $2, $3, $4, $5) returning ${COLS}`,
      [shopId, b.task, b.agentKind, b.content, b.outputSchemaKey],
    );
    return rows[0] as PromptRow;
  },
  async updateDraft(q, shopId, id, b) {
    const { rows } = await q.query<PromptRow>(
      `update public.prompt_versions set content = coalesce($3, content), output_schema_key = coalesce($4, output_schema_key)
        where id = $1 and shop_id = $2 and scope_type = 'shop' returning ${COLS}`,
      [id, shopId, b.content ?? null, b.outputSchemaKey ?? null],
    );
    return rows[0] ?? null;
  },
  async setStatus(q, shopId, id, status) {
    const { rows } = await q.query<PromptRow>(`update public.prompt_versions set status = $3 where id = $1 and shop_id = $2 and scope_type = 'shop' returning ${COLS}`, [id, shopId, status]);
    return rows[0] ?? null;
  },
  async approve(q, shopId, id, b) {
    const { rows } = await q.query<PromptRow>(
      `update public.prompt_versions set status = 'approved', eval_run_id = $3, approved_by = $4, approved_at = now()
        where id = $1 and shop_id = $2 and scope_type = 'shop' returning ${COLS}`,
      [id, shopId, b.evalRunId, b.userId],
    );
    return rows[0] ?? null;
  },
  async retire(q, shopId, id, reason) {
    const { rows } = await q.query<PromptRow>(
      `update public.prompt_versions set status = 'retired', retired_reason = $3 where id = $1 and shop_id = $2 and scope_type = 'shop' returning ${COLS}`,
      [id, shopId, reason],
    );
    return rows[0] ?? null;
  },
  async latestPassedRun(q, shopId, versionId) {
    const { rows } = await q.query<{ id: string }>(
      `select r.id from public.prompt_eval_runs r join public.prompt_versions v on v.id = r.prompt_version_id
        where r.prompt_version_id = $1 and r.shop_id = $2 and r.outcome = 'passed' and r.content_hash = v.content_hash
        order by r.created_at desc limit 1`,
      [versionId, shopId],
    );
    return rows[0]?.id ?? null;
  },
  async agentOf(q, shopId, kind, activeOnly = false) {
    const { rows } = await q.query<{ id: string }>(`select id from public.ai_agents where shop_id = $1 and scope_type = 'shop' and kind = $2 and ($3::boolean = false or status = 'active')`, [shopId, kind, activeOnly]);
    return rows[0]?.id ?? null;
  },
};
