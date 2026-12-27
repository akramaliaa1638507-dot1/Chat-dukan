import type { EmailAddressState } from "@chatdukan/shared";
import { writeAudit } from "../../audit/audit-log.js";
import type { Queryable } from "../../db/pool.js";
import { HttpError } from "../../problem.js";

type Tx = { inShopTx<T>(userId: string, shopId: string, fn: (q: Queryable) => Promise<T>): Promise<T> };
export interface EmailAddressService {
  state(userId: string, shop: { id: string }): Promise<EmailAddressState>;
  create(userId: string, shop: { id: string }, localPart: string, requestId?: string): Promise<EmailAddressState>;
}
const down = () => Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured"));
export const unavailableEmailAddressService: EmailAddressService = { state: down, create: down };

export function createEmailAddressService(deps: { tx: Tx; domain: string | null }): EmailAddressService {
  const { tx, domain } = deps;
  const state: EmailAddressService["state"] = (userId, shop) =>
    tx.inShopTx(userId, shop.id, async (q) => {
      const { rows } = await q.query<{ local_part: string }>("select local_part from public.email_addresses where shop_id = $1", [shop.id]);
      return { available: domain !== null, address: domain && rows[0] ? `${rows[0].local_part}@${domain}` : null };
    });
  return {
    state,
    async create(userId, shop, localPart, requestId) {
      if (!domain) throw new HttpError(503, "email_not_configured", "Email is not set up on this server");
      try {
        await tx.inShopTx(userId, shop.id, async (q) => {
          await q.query("insert into public.email_addresses (shop_id, local_part) values ($1, $2)", [shop.id, localPart]);
          await writeAudit(q, { shopId: shop.id, actor: { type: "user", id: userId }, action: "email.address.create", entityType: "email_address", entityId: shop.id, after: { local_part: localPart }, ...(requestId ? { requestId } : {}) });
        });
      } catch (err) {
        if ((err as { code?: string }).code !== "23505") throw err;
        // Either this shop already has an address or the name is taken. One answer for both.
        throw new HttpError(409, "email_address_unavailable", "This address cannot be used");
      }
      return state(userId, shop);
    },
  };
}
