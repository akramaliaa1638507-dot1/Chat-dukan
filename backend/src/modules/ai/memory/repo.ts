import { z } from "zod";
import type { Queryable } from "../../../db/pool.js";
import type { MemoryKind } from "@chatdukan/shared";

/**
 * Phase 33B-3c: the SQL of the assistant memory for the API (migration 35), on the transaction of a signed-in member (actor `user`, shop and
 * person of the transaction). Row security already pins every statement to the shop; every statement here names the shop anyway, so a policy
 * that is wrong in one place is still not enough to touch another shop's item. Only `kind`, `content` and `expires_at` are ever updated (the
 * column rights of migration 35). Nothing here reads or writes a customer, a message or a run.
 */
export interface MemoryRow {
  id: string;
  kind: MemoryKind;
  content: string;
  source: "human";
  created_at: Date | string;
  expires_at: Date | string;
  expired: boolean;
}

export interface MemoryRepo {
  /** The shop's items, newest first, expired ones included (marked). At most 200 rows. */
  list(q: Queryable, shopId: string): Promise<MemoryRow[]>;
  /** Null when the shop already has an item with exactly this text (nothing is written). */
  add(
    q: Queryable,
    shopId: string,
    userId: string,
    item: { kind: MemoryKind; content: string },
    months: number,
  ): Promise<MemoryRow | null>;
  /** Null when the item is not in this shop. `renewMonths` sets the expiry to that many months from now. */
  update(
    q: Queryable,
    shopId: string,
    itemId: string,
    change: { kind?: MemoryKind; content?: string; renewMonths?: number },
  ): Promise<MemoryRow | null>;
  remove(q: Queryable, shopId: string, itemId: string): Promise<boolean>;
  /** Deletes the items of the shop that expired more than `days` days ago. Returns how many. */
  purgeExpired(q: Queryable, shopId: string, days: number): Promise<number>;
}

const memoryRow = z.object({
  id: z.string(),
  kind: z.enum(["merchant_preference", "business_fact", "operating_note"]),
  content: z.string(),
  source: z.literal("human"),
  created_at: z.union([z.date(), z.string()]),
  expires_at: z.union([z.date(), z.string()]),
  expired: z.boolean(),
});

const COLUMNS = `id, kind, content, source, created_at, expires_at, (expires_at <= now()) as expired`;

export const pgMemoryRepo: MemoryRepo = {
  async list(q, shopId) {
    const { rows } = await q.query(
      `select ${COLUMNS} from public.ai_memory_items where shop_id = $1 order by created_at desc, id limit 200`,
      [shopId],
    );
    return rows.map((r) => memoryRow.parse(r));
  },
  async add(q, shopId, userId, item, months) {
    const { rows } = await q.query(
      `insert into public.ai_memory_items (shop_id, kind, content, created_by, expires_at)
       values ($1, $2, $3, $4, now() + make_interval(months => $5::int))
       on conflict (shop_id, md5(content)) do nothing
       returning ${COLUMNS}`,
      [shopId, item.kind, item.content, userId, months],
    );
    return rows[0] ? memoryRow.parse(rows[0]) : null;
  },
  async update(q, shopId, itemId, change) {
    const { rows } = await q.query(
      `update public.ai_memory_items
          set kind = coalesce($3::text, kind),
              content = coalesce($4::text, content),
              expires_at = case when $5::int is null then expires_at else now() + make_interval(months => $5::int) end
        where id = $1 and shop_id = $2
        returning ${COLUMNS}`,
      [itemId, shopId, change.kind ?? null, change.content ?? null, change.renewMonths ?? null],
    );
    return rows[0] ? memoryRow.parse(rows[0]) : null;
  },
  async remove(q, shopId, itemId) {
    const { rows } = await q.query<{ id: string }>(
      `delete from public.ai_memory_items where id = $1 and shop_id = $2 returning id`,
      [itemId, shopId],
    );
    return rows.length > 0;
  },
  async purgeExpired(q, shopId, days) {
    const { rows } = await q.query<{ id: string }>(
      `delete from public.ai_memory_items where shop_id = $1 and expires_at < now() - make_interval(days => $2::int) returning id`,
      [shopId, days],
    );
    return rows.length;
  },
};
