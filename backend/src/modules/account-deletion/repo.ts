import { z } from "zod";
import type { TxRunner } from "../../db/pool.js";

/**
 * Phase 160: the database side of the account deletion API. Every call is ONE transaction of the signed-in person (`inUserTx`: actor `user`,
 * `app.user_id` set) and is one of the four definer functions of migration 61. No table is read or written here, and no person id is an argument
 * of those functions: the person is always the caller.
 */
export interface PendingRequest {
  id: string;
  status: "pending";
  requestedAt: string;
  dueAt: string;
}
export interface SoleOwnerShop {
  shopId: string;
  shopName: string;
  candidates: { userId: string; displayName: string | null }[];
}
export type ShopChoice =
  | { shop_id: string; choice: "close" }
  | { shop_id: string; choice: "transfer"; new_owner_user_id: string };

export interface AccountDeletionRepo {
  current(userId: string): Promise<PendingRequest | null>;
  soleOwnerShops(userId: string): Promise<SoleOwnerShop[]>;
  request(userId: string, choices: ShopChoice[]): Promise<{ id: string; dueAt: string }>;
  cancel(userId: string): Promise<void>;
}

const TS = (c: string): string => `to_char(${c} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;
const currentRow = z.object({
  id: z.string().uuid(),
  status: z.literal("pending"),
  requested_at: z.string(),
  due_at: z.string(),
});
const shopRow = z.object({
  shop_id: z.string().uuid(),
  shop_name: z.string(),
  candidate_user_id: z.string().uuid().nullable(),
  candidate_name: z.string().nullable(),
});
const requestedRow = z.object({ id: z.string().uuid(), due_at: z.string() });

export function createAccountDeletionRepo(tx: TxRunner): AccountDeletionRepo {
  return {
    async current(userId) {
      const { rows } = await tx.inUserTx(userId, (q) =>
        q.query(
          `select id, status, ${TS("requested_at")} as requested_at, ${TS("due_at")} as due_at from private.account_deletion_current()`,
        ),
      );
      const r = rows[0];
      if (r === undefined) return null;
      const p = currentRow.parse(r);
      return { id: p.id, status: p.status, requestedAt: p.requested_at, dueAt: p.due_at };
    },
    async soleOwnerShops(userId) {
      const { rows } = await tx.inUserTx(userId, (q) =>
        q.query(
          "select shop_id, shop_name, candidate_user_id, candidate_name from private.account_deletion_sole_owner_shops()",
        ),
      );
      const byShop = new Map<string, SoleOwnerShop>();
      for (const raw of rows) {
        const r = shopRow.parse(raw);
        const shop = byShop.get(r.shop_id) ?? {
          shopId: r.shop_id,
          shopName: r.shop_name,
          candidates: [],
        };
        if (r.candidate_user_id !== null)
          shop.candidates.push({ userId: r.candidate_user_id, displayName: r.candidate_name });
        byShop.set(r.shop_id, shop);
      }
      return [...byShop.values()];
    },
    async request(userId, choices) {
      const { rows } = await tx.inUserTx(userId, (q) =>
        q.query(
          `select id, ${TS("due_at")} as due_at from private.request_account_deletion($1::jsonb)`,
          [JSON.stringify(choices)],
        ),
      );
      const p = requestedRow.parse(rows[0]);
      return { id: p.id, dueAt: p.due_at };
    },
    async cancel(userId) {
      await tx.inUserTx(userId, (q) => q.query("select private.cancel_account_deletion() as ok"));
    },
  };
}
