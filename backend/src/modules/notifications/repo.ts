import type { NotificationChannel, NotificationKind } from "@chatdukan/shared";
import type { Queryable } from "../../db/pool.js";

export interface NotificationRow {
  id: string;
  kind: NotificationKind;
  conversation_id: string | null;
  created_at: Date | string;
}

export interface NewNotification {
  kind: NotificationKind;
  conversationId: string | null;
  dedupeKey: string;
}

/** Runs on the Queryable of a shop transaction: row level security shows this shop's rows only. */
export interface NotificationsRepo {
  /** The caller's active membership and when it began, or null. */
  membershipOf(
    q: Queryable,
    shopId: string,
    userId: string,
  ): Promise<{ id: string; created_at: Date | string } | null>;
  list(q: Queryable, shopId: string, limit: number): Promise<NotificationRow[]>;
  /** Notifications of the shop newer than `since`. */
  countSince(q: Queryable, shopId: string, since: Date | string): Promise<number>;
  readMark(q: Queryable, shopId: string, membershipId: string): Promise<Date | string | null>;
  /** Sets the mark to the database clock. */
  setReadMark(q: Queryable, shopId: string, membershipId: string): Promise<void>;
  preferences(
    q: Queryable,
    shopId: string,
    membershipId: string,
  ): Promise<{ channel: NotificationChannel; enabled: boolean }[]>;
  setPreference(
    q: Queryable,
    shopId: string,
    membershipId: string,
    channel: NotificationChannel,
    enabled: boolean,
  ): Promise<void>;
  /** Worker only. The new id, or null when the key already exists (a repeated job) or the conversation is gone. */
  insert(q: Queryable, shopId: string, n: NewNotification): Promise<string | null>;
  /** Saves a phone push token for this member (phase 23-3). Safe to repeat; a token that was switched off is switched on again. */
  registerToken(q: Queryable, shopId: string, membershipId: string, token: string): Promise<void>;
  removeToken(q: Queryable, shopId: string, membershipId: string, token: string): Promise<void>;
}

export const pgNotificationsRepo: NotificationsRepo = {
  async membershipOf(q, shopId, userId) {
    const { rows } = await q.query<{ id: string; created_at: Date | string }>(
      "select id, created_at from public.memberships where shop_id = $1 and user_id = $2 and status = 'active'",
      [shopId, userId],
    );
    return rows[0] ?? null;
  },

  async list(q, shopId, limit) {
    const { rows } = await q.query<NotificationRow>(
      "select id, kind, conversation_id, created_at from public.notifications where shop_id = $1 order by created_at desc, id desc limit $2",
      [shopId, limit],
    );
    return rows;
  },

  async countSince(q, shopId, since) {
    const { rows } = await q.query<{ n: string }>(
      "select count(*)::text as n from public.notifications where shop_id = $1 and created_at > $2",
      [shopId, since],
    );
    return Number(rows[0]?.n ?? "0");
  },

  async readMark(q, shopId, membershipId) {
    const { rows } = await q.query<{ read_up_to: Date | string }>(
      "select read_up_to from public.notification_read_marks where shop_id = $1 and membership_id = $2",
      [shopId, membershipId],
    );
    return rows[0]?.read_up_to ?? null;
  },

  async setReadMark(q, shopId, membershipId) {
    await q.query(
      `insert into public.notification_read_marks (shop_id, membership_id, read_up_to) values ($1, $2, now())
       on conflict (shop_id, membership_id) do update set read_up_to = excluded.read_up_to`,
      [shopId, membershipId],
    );
  },

  async preferences(q, shopId, membershipId) {
    const { rows } = await q.query<{ channel: NotificationChannel; enabled: boolean }>(
      "select channel, enabled from public.notification_preferences where shop_id = $1 and membership_id = $2",
      [shopId, membershipId],
    );
    return rows;
  },

  async setPreference(q, shopId, membershipId, channel, enabled) {
    await q.query(
      `insert into public.notification_preferences (shop_id, membership_id, channel, enabled) values ($1, $2, $3, $4)
       on conflict (shop_id, membership_id, channel) do update set enabled = excluded.enabled`,
      [shopId, membershipId, channel, enabled],
    );
  },

  async insert(q, shopId, n) {
    // A conversation erased before the job ran (customer erasure) gives no row and no error: there is nothing left to point at.
    const { rows } = await q.query<{ id: string }>(
      `insert into public.notifications (shop_id, kind, conversation_id, dedupe_key)
       select $1, $2, $3::uuid, $4
        where $3::uuid is null or exists (select 1 from public.conversations c where c.shop_id = $1 and c.id = $3::uuid)
       on conflict (shop_id, dedupe_key) do nothing returning id`,
      [shopId, n.kind, n.conversationId, n.dedupeKey],
    );
    return rows[0]?.id ?? null;
  },

  async registerToken(q, shopId, membershipId, token) {
    await q.query(
      `insert into public.notification_endpoints (shop_id, membership_id, channel, token) values ($1, $2, 'push', $3)
       on conflict (shop_id, membership_id, channel, token) do update set disabled_at = null`,
      [shopId, membershipId, token],
    );
  },

  async removeToken(q, shopId, membershipId, token) {
    await q.query(
      "delete from public.notification_endpoints where shop_id = $1 and membership_id = $2 and channel = 'push' and token = $3",
      [shopId, membershipId, token],
    );
  },
};
