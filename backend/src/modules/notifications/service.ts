import { NOTIFICATION_CHANNELS, NOTIFICATION_DEFAULTS } from "@chatdukan/shared";
import type {
  MarkReadResult,
  NotificationAck,
  NotificationPreferences,
  Notifications,
  PushTokenRequest,
  UpdateNotificationPreferencesRequest,
} from "@chatdukan/shared";
import type { Queryable, TxRunner } from "../../db/pool.js";
import { HttpError } from "../../problem.js";
import type { NotificationsRepo } from "./repo.js";

export interface NotificationsService {
  list(userId: string, shop: { id: string }, limit: number): Promise<Notifications>;
  /** Marks everything up to now as read, for the caller only. */
  markAllRead(userId: string, shop: { id: string }): Promise<MarkReadResult>;
  preferences(userId: string, shop: { id: string }): Promise<NotificationPreferences>;
  updatePreferences(
    userId: string,
    shop: { id: string },
    body: UpdateNotificationPreferencesRequest,
  ): Promise<NotificationPreferences>;
  /** Phase 23-3: this phone's push token, for the caller only. */
  registerPushToken(
    userId: string,
    shop: { id: string },
    body: PushTokenRequest,
  ): Promise<NotificationAck>;
  removePushToken(
    userId: string,
    shop: { id: string },
    body: PushTokenRequest,
  ): Promise<NotificationAck>;
}

const unavailable = <T extends object>(): T =>
  new Proxy({} as T, {
    get: () => () =>
      Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured")),
  });
export const unavailableNotificationsService: NotificationsService =
  unavailable<NotificationsService>();

const iso = (d: Date | string): string => (d instanceof Date ? d.toISOString() : d);
const ms = (d: Date | string): number => (d instanceof Date ? d.getTime() : new Date(d).getTime());

/**
 * The notification list of a shop (phase 23-1). Every call is ONE shop transaction. The caller's membership comes from the verified sign-in
 * (never from the request), so a member reads and changes only their own mark and switches. Unread is a number per member: a
 * notification is unread when it is newer than the member's read mark, or newer than their membership when they never marked.
 * `in_app` off hides the number (0), not the list.
 */
export function createNotificationsService(deps: {
  tx: TxRunner;
  repo: NotificationsRepo;
}): NotificationsService {
  const { tx, repo } = deps;
  const notMember = () =>
    new HttpError(403, "forbidden", "You are not an active member of this shop");

  async function prefsOf(
    q: Queryable,
    shopId: string,
    membershipId: string,
  ): Promise<NotificationPreferences> {
    const out: NotificationPreferences = { ...NOTIFICATION_DEFAULTS };
    for (const r of await repo.preferences(q, shopId, membershipId)) out[r.channel] = r.enabled;
    return out;
  }

  return {
    list(userId, shop, limit) {
      return tx.inShopTx(userId, shop.id, async (q) => {
        const me = await repo.membershipOf(q, shop.id, userId);
        if (!me) throw notMember();
        const since = (await repo.readMark(q, shop.id, me.id)) ?? me.created_at;
        const [rows, unread, prefs] = await Promise.all([
          repo.list(q, shop.id, limit),
          repo.countSince(q, shop.id, since),
          prefsOf(q, shop.id, me.id),
        ]);
        return {
          notifications: rows.map((r) => ({
            id: r.id,
            kind: r.kind,
            conversation_id: r.conversation_id,
            created_at: iso(r.created_at),
            read: ms(r.created_at) <= ms(since),
          })),
          unread_count: prefs.in_app ? unread : 0,
        };
      });
    },

    markAllRead(userId, shop) {
      return tx.inShopTx(userId, shop.id, async (q) => {
        const me = await repo.membershipOf(q, shop.id, userId);
        if (!me) throw notMember();
        await repo.setReadMark(q, shop.id, me.id);
        return { unread_count: 0 as const };
      });
    },

    preferences(userId, shop) {
      return tx.inShopTx(userId, shop.id, async (q) => {
        const me = await repo.membershipOf(q, shop.id, userId);
        if (!me) throw notMember();
        return prefsOf(q, shop.id, me.id);
      });
    },

    updatePreferences(userId, shop, body) {
      return tx.inShopTx(userId, shop.id, async (q) => {
        const me = await repo.membershipOf(q, shop.id, userId);
        if (!me) throw notMember();
        for (const channel of NOTIFICATION_CHANNELS) {
          const v = body[channel];
          if (v !== undefined) await repo.setPreference(q, shop.id, me.id, channel, v);
        }
        return prefsOf(q, shop.id, me.id);
      });
    },

    registerPushToken(userId, shop, body) {
      return tx.inShopTx(userId, shop.id, async (q) => {
        const me = await repo.membershipOf(q, shop.id, userId);
        if (!me) throw notMember();
        await repo.registerToken(q, shop.id, me.id, body.token);
        return { ok: true as const };
      });
    },

    removePushToken(userId, shop, body) {
      return tx.inShopTx(userId, shop.id, async (q) => {
        const me = await repo.membershipOf(q, shop.id, userId);
        if (!me) throw notMember();
        await repo.removeToken(q, shop.id, me.id, body.token);
        return { ok: true as const };
      });
    },
  };
}
