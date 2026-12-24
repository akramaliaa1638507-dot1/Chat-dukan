import type { AuditEntry, AuditPage } from "@chatdukan/shared";
import { toPage } from "../audit/store.js";
import type { AuditStore } from "../audit/store.js";

/** In-memory audit reader for route tests. It records which shop id and user id the route passed in. */
export class FakeAuditStore implements AuditStore {
  readonly rows = new Map<string, AuditEntry[]>(); // shopId -> entries, newest first
  readonly calls: { userId: string; shopId: string; limit: number; before: string | null }[] = [];

  listForShop(
    userId: string,
    shopId: string,
    opts: { limit: number; before: string | null },
  ): Promise<AuditPage> {
    this.calls.push({ userId, shopId, ...opts });
    const all = this.rows.get(shopId) ?? [];
    const older =
      opts.before === null ? all : all.filter((r) => BigInt(r.id) < BigInt(opts.before as string));
    return Promise.resolve(toPage(older.slice(0, opts.limit + 1), opts.limit));
  }
}
