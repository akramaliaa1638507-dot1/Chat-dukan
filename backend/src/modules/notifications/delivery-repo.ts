import type { Queryable } from "../../db/pool.js";
import type { NotificationKind } from "@chatdukan/shared";

export interface Recipient {
  membership_id: string;
  email: string | null;
  email_enabled: boolean;
  push_enabled: boolean;
}

export interface DeliveryRecord {
  notificationId: string;
  membershipId: string;
  channel: "email" | "push";
  status: "sent" | "skipped" | "failed";
  reason: string | null;
}

/** Worker side of phase 23-3. Runs on the Queryable of a shop transaction of the worker. */
export interface DeliveryRepo {
  notification(
    q: Queryable,
    shopId: string,
    id: string,
  ): Promise<{ id: string; kind: NotificationKind; conversation_id: string | null } | null>;
  /** Active members who may read conversations, with their address and switches (private.notification_recipients). */
  recipients(q: Queryable, shopId: string): Promise<Recipient[]>;
  pushTokens(q: Queryable, shopId: string, membershipId: string): Promise<string[]>;
  /** What was already decided for this notification, as "<membership id>:<channel>". */
  decided(q: Queryable, shopId: string, notificationId: string): Promise<Set<string>>;
  /** True when a `sent` row of this member, channel AND notification kind is younger than `seconds` (a message alert never holds back a hand-over alert). */
  sentRecently(
    q: Queryable,
    shopId: string,
    membershipId: string,
    channel: "email" | "push",
    seconds: number,
    kind: NotificationKind,
  ): Promise<boolean>;
  record(q: Queryable, shopId: string, r: DeliveryRecord): Promise<void>;
  disableToken(q: Queryable, shopId: string, membershipId: string, token: string): Promise<void>;
}

export const pgDeliveryRepo: DeliveryRepo = {
  async notification(q, shopId, id) {
    const { rows } = await q.query<{
      id: string;
      kind: NotificationKind;
      conversation_id: string | null;
    }>(
      "select id, kind, conversation_id from public.notifications where shop_id = $1 and id = $2",
      [shopId, id],
    );
    return rows[0] ?? null;
  },

  async recipients(q, shopId) {
    const { rows } = await q.query<Recipient>(
      "select membership_id, email, email_enabled, push_enabled from private.notification_recipients($1)",
      [shopId],
    );
    return rows;
  },

  async pushTokens(q, shopId, membershipId) {
    const { rows } = await q.query<{ token: string }>(
      "select token from public.notification_endpoints where shop_id = $1 and membership_id = $2 and channel = 'push' and disabled_at is null order by created_at",
      [shopId, membershipId],
    );
    return rows.map((r) => r.token);
  },

  async decided(q, shopId, notificationId) {
    const { rows } = await q.query<{ membership_id: string; channel: string }>(
      "select membership_id, channel from public.notification_deliveries where shop_id = $1 and notification_id = $2",
      [shopId, notificationId],
    );
    return new Set(rows.map((r) => `${r.membership_id}:${r.channel}`));
  },

  async sentRecently(q, shopId, membershipId, channel, seconds, kind) {
    const { rows } = await q.query(
      `select 1 from public.notification_deliveries d join public.notifications n on n.shop_id = d.shop_id and n.id = d.notification_id
        where d.shop_id = $1 and d.membership_id = $2 and d.channel = $3 and d.status = 'sent' and n.kind = $5 and d.created_at > now() - make_interval(secs => $4) limit 1`,
      [shopId, membershipId, channel, seconds, kind],
    );
    return rows.length > 0;
  },

  async record(q, shopId, r) {
    await q.query(
      "insert into public.notification_deliveries (shop_id, notification_id, membership_id, channel, status, reason) values ($1, $2, $3, $4, $5, $6) on conflict (notification_id, membership_id, channel) do nothing",
      [shopId, r.notificationId, r.membershipId, r.channel, r.status, r.reason],
    );
  },

  async disableToken(q, shopId, membershipId, token) {
    await q.query(
      "update public.notification_endpoints set disabled_at = now() where shop_id = $1 and membership_id = $2 and channel = 'push' and token = $3",
      [shopId, membershipId, token],
    );
  },
};
