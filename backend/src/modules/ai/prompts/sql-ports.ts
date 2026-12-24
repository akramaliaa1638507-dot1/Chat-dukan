import { z } from "zod";
import { AGENT_KINDS } from "@chatdukan/shared";
import type { TxRunner } from "../../../db/pool.js";
import { hashPromptText } from "./text-hash.js";
import type { ActivePrompt, ActivePrompts, ActivePromptQuery } from "./types.js";

/**
 * Reads the ACTIVE prompts of a task through the definer function `private.ai_get_active_prompts` (phase 25A). The shared prompts are
 * platform data that no backend role can read directly, so this is the only way in. FAIL CLOSED: a database error, an odd answer,
 * a bad task name, or a prompt whose text does not match its hash all give null, and the caller (the gateway, phase 25B) must refuse the call.
 */
const row = z.object({
  id: z.string().uuid(),
  version: z.number().int().positive(),
  content: z.string().min(1).max(20000),
  content_hash: z.string().regex(/^[0-9a-f]{64}$/),
  output_schema_key: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/),
});
const answer = z.object({ shared: row.nullable(), shop: row.nullable() });
const taskName = /^[a-z0-9_]{1,64}$/;

function toPrompt(r: z.infer<typeof row>): ActivePrompt | null {
  // The text must still be the text that was evaluated and approved.
  if (hashPromptText(r.content) !== r.content_hash) return null;
  return {
    id: r.id,
    version: r.version,
    content: r.content,
    contentHash: r.content_hash,
    outputSchemaKey: r.output_schema_key,
  };
}

export async function getActivePrompts(
  tx: TxRunner,
  query: ActivePromptQuery,
): Promise<ActivePrompts | null> {
  if (!taskName.test(query.task) || !AGENT_KINDS.includes(query.agentKind)) return null;
  if ((query.agentKind === "company_assistant") !== (query.shopId === null)) return null;
  try {
    const { rows } = await tx.inJobTx(query.shopId, (q) =>
      q.query<{ p: unknown }>("select private.ai_get_active_prompts($1, $2, $3) as p", [
        query.shopId,
        query.task,
        query.agentKind,
      ]),
    );
    const raw = rows[0]?.p;
    if (raw === null || raw === undefined) return null;
    const parsed = answer.safeParse(raw);
    if (!parsed.success) return null;
    const shared = parsed.data.shared ? toPrompt(parsed.data.shared) : null;
    const shop = parsed.data.shop ? toPrompt(parsed.data.shop) : null;
    // A row that failed the hash check is not "no prompt", it is a broken prompt: refuse the whole answer.
    if ((parsed.data.shared && !shared) || (parsed.data.shop && !shop)) return null;
    return { shared, shop };
  } catch {
    return null;
  }
}
