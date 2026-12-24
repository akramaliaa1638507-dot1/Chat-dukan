import type {
  CreateMemoryRequest,
  MemoryItem,
  MemoryList,
  UpdateMemoryRequest,
} from "@chatdukan/shared";
import { MEMORY_LIMITS } from "@chatdukan/shared";
import { writeAudit } from "../../../audit/audit-log.js";
import type { TxRunner } from "../../../db/pool.js";
import { HttpError } from "../../../problem.js";
import type { MemoryRepo, MemoryRow } from "./repo.js";

export interface MemoryService {
  list(userId: string, shop: { id: string }): Promise<MemoryList>;
  add(
    userId: string,
    shop: { id: string },
    body: CreateMemoryRequest,
    requestId?: string,
  ): Promise<MemoryItem>;
  update(
    userId: string,
    shop: { id: string },
    itemId: string,
    body: UpdateMemoryRequest,
    requestId?: string,
  ): Promise<MemoryItem>;
  remove(userId: string, shop: { id: string }, itemId: string, requestId?: string): Promise<void>;
}

const unavailable = <T extends object>(): T =>
  new Proxy({} as T, {
    get: () => () =>
      Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured")),
  });
export const unavailableMemoryService: MemoryService = unavailable<MemoryService>();

const notFound = (): HttpError => new HttpError(404, "memory_not_found", "Memory item not found");
const iso = (d: Date | string): string => (d instanceof Date ? d.toISOString() : d);

export const toMemoryItem = (r: MemoryRow): MemoryItem => ({
  id: r.id,
  kind: r.kind,
  content: r.content,
  source: r.source,
  created_at: iso(r.created_at),
  expires_at: iso(r.expires_at),
  expired: r.expired,
});

/**
 * The refusals of migration 35 (codes CD030, CD033, CD036), its check constraints and its unique text, as clear answers. Anything else goes to
 * the error handler (a 500 with no detail).
 */
export function mapMemoryDbError(err: unknown): unknown {
  const code =
    typeof err === "object" && err !== null ? (err as { code?: unknown }).code : undefined;
  switch (code) {
    case "CD030":
    case "CD033":
      return new HttpError(403, "forbidden", "You may not change the memory of this shop");
    case "CD036":
      return new HttpError(
        409,
        "memory_full",
        "The memory of this shop is full, delete an item first",
      );
    case "23505":
      return new HttpError(409, "memory_exists", "This memory item already exists");
    case "23514":
      return new HttpError(
        422,
        "validation_error",
        "The text does not meet the rules of the memory",
      );
    default:
      return err;
  }
}

/**
 * The assistant memory of one shop (phase 33B-3c). Every call is ONE shop transaction by the verified user; the route has already checked
 * `ai.use` for reading and `ai.manage` for writing, and the database checks `ai.manage` again (guard and policies). A change writes its audit
 * row in the same transaction. The audit row keeps the kind and the length of the text, never the text (a memory item is removed when the
 * merchant deletes it, an audit row stays). Adding an item first deletes the items that expired more than 90 days ago (no audit row: that is
 * retention, not a decision). Nothing here calls the AI, and the AI cannot write here: the actor of every write is the person.
 */
export function createMemoryService(deps: { tx: TxRunner; repo: MemoryRepo }): MemoryService {
  const { tx, repo } = deps;
  const run = <T>(
    userId: string,
    shop: { id: string },
    fn: (q: Parameters<MemoryRepo["list"]>[0]) => Promise<T>,
  ): Promise<T> =>
    tx.inShopTx(userId, shop.id, fn).catch((err: unknown) => {
      throw mapMemoryDbError(err);
    });

  return {
    list: (userId, shop) =>
      run(userId, shop, async (q) => ({
        items: (await repo.list(q, shop.id)).map(toMemoryItem),
        max_items: MEMORY_LIMITS.maxItems,
      })),

    add: (userId, shop, body, requestId) =>
      run(userId, shop, async (q) => {
        await repo.purgeExpired(q, shop.id, MEMORY_LIMITS.purgeAfterDays);
        const row = await repo.add(
          q,
          shop.id,
          userId,
          { kind: body.kind, content: body.content },
          MEMORY_LIMITS.defaultMonths,
        );
        if (!row) throw new HttpError(409, "memory_exists", "This memory item already exists");
        await writeAudit(q, {
          shopId: shop.id,
          actor: { type: "user", id: userId },
          action: "ai.memory.add",
          entityType: "ai_memory_item",
          entityId: row.id,
          before: null,
          after: { kind: row.kind, length: row.content.length },
          ...(requestId ? { requestId } : {}),
        });
        return toMemoryItem(row);
      }),

    update: (userId, shop, itemId, body, requestId) =>
      run(userId, shop, async (q) => {
        const row = await repo.update(q, shop.id, itemId, {
          ...(body.kind !== undefined ? { kind: body.kind } : {}),
          ...(body.content !== undefined ? { content: body.content } : {}),
          ...(body.renew ? { renewMonths: MEMORY_LIMITS.defaultMonths } : {}),
        });
        if (!row) throw notFound();
        await writeAudit(q, {
          shopId: shop.id,
          actor: { type: "user", id: userId },
          action: "ai.memory.update",
          entityType: "ai_memory_item",
          entityId: row.id,
          before: null,
          after: {
            kind: row.kind,
            length: row.content.length,
            text_changed: body.content !== undefined,
            renewed: body.renew === true,
          },
          ...(requestId ? { requestId } : {}),
        });
        return toMemoryItem(row);
      }),

    remove: (userId, shop, itemId, requestId) =>
      run(userId, shop, async (q) => {
        if (!(await repo.remove(q, shop.id, itemId))) throw notFound();
        await writeAudit(q, {
          shopId: shop.id,
          actor: { type: "user", id: userId },
          action: "ai.memory.delete",
          entityType: "ai_memory_item",
          entityId: itemId,
          before: null,
          after: null,
          ...(requestId ? { requestId } : {}),
        });
      }),
  };
}
