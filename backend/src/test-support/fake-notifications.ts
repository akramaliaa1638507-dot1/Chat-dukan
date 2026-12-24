import type { NotificationChannel } from "@chatdukan/shared";
import type { Queryable } from "../db/pool.js";
import type {
  NewNotification,
  NotificationRow,
  NotificationsRepo,
} from "../modules/notifications/repo.js";
import type { FakePrivacyEnv } from "./fake-privacy.js";

interface Row extends NotificationRow {
  shop_id: string;
  dedupe_key: string;
}

/**
 * In-memory stand-in for the three notification tables, used only in tests. State lives in the privacy environment so a failed
 * transaction rolls it back. It does NOT test the SQL (supabase/tests/notifications.sql does). Every caller that reaches it counts as an
 * active member: the real membership check is `requireShop` before the service, and the SQL.
 */
export class FakeNotifications implements NotificationsRepo {
  private n = 0;
  /** When a membership began (for the "never marked" rule). Tests may change it. */
  memberSince: string = "2026-11-01T00:00:00.000Z";
  constructor(private readonly env: FakePrivacyEnv) {}

  get rows(): Row[] {
    return (this.env.state["notifications"] ??= []) as Row[];
  }
  get marks(): Map<string, string> {
    return (this.env.state["notificationMarks"] ??= new Map<string, string>()) as Map<
      string,
      string
    >;
  }
  get prefs(): Map<string, boolean> {
    return (this.env.state["notificationPrefs"] ??= new Map<string, boolean>()) as Map<
      string,
      boolean
    >;
  }

  seed(
    shopId: string,
    o: { kind?: NotificationRow["kind"]; conversationId?: string | null; at: string },
  ): Row {
    this.n += 1;
    const row: Row = {
      shop_id: shopId,
      id: `80000000-0000-4000-8000-${String(this.n).padStart(12, "0")}`,
      kind: o.kind ?? "message_received",
      conversation_id: o.conversationId ?? null,
      created_at: o.at,
      dedupe_key: `seed:${this.n}`,
    };
    this.rows.push(row);
    return row;
  }

  membershipOf(
    _q: Queryable,
    shopId: string,
    userId: string,
  ): Promise<{ id: string; created_at: string } | null> {
    return Promise.resolve({ id: `${shopId}:${userId}`, created_at: this.memberSince });
  }
  list(_q: Queryable, shopId: string, limit: number): Promise<NotificationRow[]> {
    const mine = this.rows
      .filter((r) => r.shop_id === shopId)
      .sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0));
    return Promise.resolve(
      mine.slice(0, limit).map(({ shop_id: _s, dedupe_key: _d, ...rest }) => ({ ...rest })),
    );
  }
  countSince(_q: Queryable, shopId: string, since: Date | string): Promise<number> {
    const t = new Date(since).getTime();
    return Promise.resolve(
      this.rows.filter((r) => r.shop_id === shopId && new Date(r.created_at).getTime() > t).length,
    );
  }
  readMark(_q: Queryable, shopId: string, membershipId: string): Promise<string | null> {
    return Promise.resolve(this.marks.get(`${shopId}:${membershipId}`) ?? null);
  }
  setReadMark(_q: Queryable, shopId: string, membershipId: string): Promise<void> {
    this.marks.set(`${shopId}:${membershipId}`, this.now());
    return Promise.resolve();
  }
  /** The fake database clock. Tests set it. */
  now: () => string = () => "2026-11-20T12:00:00.000Z";
  preferences(
    _q: Queryable,
    shopId: string,
    membershipId: string,
  ): Promise<{ channel: NotificationChannel; enabled: boolean }[]> {
    const out: { channel: NotificationChannel; enabled: boolean }[] = [];
    for (const [k, enabled] of this.prefs) {
      const [s, m, channel] = k.split("|");
      if (s === shopId && m === membershipId && channel)
        out.push({ channel: channel as NotificationChannel, enabled });
    }
    return Promise.resolve(out);
  }
  setPreference(
    _q: Queryable,
    shopId: string,
    membershipId: string,
    channel: NotificationChannel,
    enabled: boolean,
  ): Promise<void> {
    this.prefs.set(`${shopId}|${membershipId}|${channel}`, enabled);
    return Promise.resolve();
  }
  insert(_q: Queryable, shopId: string, n: NewNotification): Promise<string | null> {
    if (this.rows.some((r) => r.shop_id === shopId && r.dedupe_key === n.dedupeKey))
      return Promise.resolve(null);
    const row = this.seed(shopId, {
      kind: n.kind,
      conversationId: n.conversationId,
      at: this.now(),
    });
    row.dedupe_key = n.dedupeKey;
    return Promise.resolve(row.id);
  }
  get tokens(): Set<string> {
    return (this.env.state["notificationTokens"] ??= new Set<string>()) as Set<string>;
  }
  registerToken(_q: Queryable, shopId: string, membershipId: string, token: string): Promise<void> {
    this.tokens.add(`${shopId}|${membershipId}|${token}`);
    return Promise.resolve();
  }
  removeToken(_q: Queryable, shopId: string, membershipId: string, token: string): Promise<void> {
    this.tokens.delete(`${shopId}|${membershipId}|${token}`);
    return Promise.resolve();
  }
}
