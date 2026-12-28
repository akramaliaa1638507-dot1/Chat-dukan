import { adminSmsApprovalRequestSchema, type AdminSmsList, type SmsSettingsRequest, type SmsSettingsState } from "@chatdukan/shared";
import { writeAudit } from "../../audit/audit-log.js";
import type { Queryable, TxRunner } from "../../db/pool.js";
import { HttpError } from "../../problem.js";
import { mapAdminDbError } from "../platform-admin/service.js";

export interface SmsSettingsService {
  state(userId: string, shopId: string): Promise<SmsSettingsState>;
  save(userId: string, shopId: string, input: SmsSettingsRequest, requestId?: string): Promise<SmsSettingsState>;
  adminList(userId: string): Promise<AdminSmsList>;
  adminSet(userId: string, body: unknown): Promise<AdminSmsList>;
}

const down = () => Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured"));
export const unavailableSmsSettingsService: SmsSettingsService = { state: down, save: down, adminList: down, adminSet: down };

export function createSmsSettingsService(deps: { tx: Pick<TxRunner, "inShopTx" | "inUserTx"> }): SmsSettingsService {
  const { tx } = deps;
  const read = async (q: Queryable, shopId: string): Promise<SmsSettingsState> => {
    const { rows } = await q.query<{ enabled: boolean; language: "en" | "ur"; approved: boolean }>(
      "select s.enabled, s.language, coalesce(s.approved_at is not null and s.approved_name = h.name, false) as approved from public.sms_settings s join public.shops h on h.id = s.shop_id where s.shop_id = $1",
      [shopId],
    );
    return rows[0] ?? { enabled: false, language: "ur", approved: false };
  };
  const guarded = async <T>(run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (err) {
      throw mapAdminDbError(err);
    }
  };
  const adminList: SmsSettingsService["adminList"] = (userId) =>
    guarded(() =>
      tx.inUserTx(userId, async (q) => ({
        shops: (await q.query<AdminSmsList["shops"][number]>("select shop_id, shop_name, language, approved from private.admin_list_sms_requests()")).rows,
      })),
    );
  return {
    state: (userId, shopId) => tx.inShopTx(userId, shopId, (q) => read(q, shopId)),
    save: (userId, shopId, input, requestId) =>
      tx.inShopTx(userId, shopId, async (q) => {
        await q.query(
          "insert into public.sms_settings (shop_id, enabled, language) values ($1, $2, $3) on conflict (shop_id) do update set enabled = excluded.enabled, language = excluded.language",
          [shopId, input.enabled, input.language],
        );
        await writeAudit(q, { shopId, actor: { type: "user", id: userId }, action: "sms.settings.update", entityType: "sms_settings", entityId: shopId, after: { enabled: input.enabled, language: input.language }, ...(requestId ? { requestId } : {}) });
        return read(q, shopId);
      }),
    adminList,
    async adminSet(userId, body) {
      const parsed = adminSmsApprovalRequestSchema.safeParse(body);
      if (!parsed.success) throw new HttpError(422, "validation_error", "Validation failed");
      const { shop_id, shop_name, approved } = parsed.data;
      const changed = await guarded(() =>
        tx.inUserTx(userId, async (q) => (await q.query<{ ok: boolean }>("select private.admin_set_sms_approval($1, $2, $3) as ok", [shop_id, shop_name, approved])).rows[0]?.ok),
      );
      if (!changed) throw new HttpError(409, "conflict", "The shop changed; read the list again");
      return adminList(userId);
    },
  };
}
