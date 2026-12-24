import { z } from "zod";
import type { Queryable } from "../../../db/pool.js";

const rows = z.array(z.object({ tool_key: z.string() }));

/**
 * Phase 33A-3b-2: the tool keys an agent has an ENABLED grant for, on the transaction of the job (actor `system`, shop of the job; the worker
 * role may read `ai_tool_grants`, migration 20261102120000). Only a hint for what the model is told about: the executor checks the grant again
 * at every call.
 */
export async function loadGrantedToolKeys(q: Queryable, agentId: string): Promise<string[]> {
  const { rows: r } = await q.query(
    "select tool_key from public.ai_tool_grants where agent_id = $1 and enabled order by tool_key limit 100",
    [agentId],
  );
  return rows.parse(r).map((x) => x.tool_key);
}
