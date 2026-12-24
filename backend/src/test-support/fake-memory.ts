import type { Queryable } from "../db/pool.js";
import type { MemoryRepo, MemoryRow } from "../modules/ai/memory/repo.js";
import type { MemoryKind } from "@chatdukan/shared";

interface Item extends MemoryRow {
  shopId: string;
}

let n = 0;
const uuid = (): string => `00000000-0000-4000-9000-${String(++n).padStart(12, "0")}`;
const dbError = (code: string): Error => Object.assign(new Error(`db ${code}`), { code });
const MONTH_MS = 30 * 24 * 3600 * 1000;

/**
 * In-memory stand-in for `ai_memory_items`, tests only. It mimics what the database enforces for the API: every statement is pinned to the shop,
 * the same text twice in one shop is one item (add answers null), 100 items that have not expired is the end (CD036), only kind, content and
 * expiry change. It does NOT test the SQL, the check constraints or the row security (supabase/tests/ai_memory_items.sql does).
 */
export class FakeMemoryRepo implements MemoryRepo {
  items: Item[] = [];
  now = (): number => Date.now();

  seed(shopId: string, kind: MemoryKind, content: string, expiresInMs = 12 * MONTH_MS): string {
    const id = uuid();
    const t = this.now();
    this.items.push({
      id,
      shopId,
      kind,
      content,
      source: "human",
      created_at: new Date(t - 1000 * this.items.length).toISOString(),
      expires_at: new Date(t + expiresInMs).toISOString(),
      expired: expiresInMs <= 0,
    });
    return id;
  }
  private out = (i: Item): MemoryRow => ({
    id: i.id,
    kind: i.kind,
    content: i.content,
    source: i.source,
    created_at: i.created_at,
    expires_at: i.expires_at,
    expired: new Date(i.expires_at as string).getTime() <= this.now(),
  });

  list(_q: Queryable, shopId: string) {
    return Promise.resolve(this.items.filter((i) => i.shopId === shopId).map(this.out));
  }
  add(
    _q: Queryable,
    shopId: string,
    _userId: string,
    item: { kind: MemoryKind; content: string },
    months: number,
  ) {
    const mine = this.items.filter((i) => i.shopId === shopId);
    if (mine.some((i) => i.content === item.content)) return Promise.resolve(null);
    if (mine.filter((i) => new Date(i.expires_at as string).getTime() > this.now()).length >= 100)
      return Promise.reject(dbError("CD036"));
    const id = this.seed(shopId, item.kind, item.content, months * MONTH_MS);
    return Promise.resolve(this.out(this.items.find((i) => i.id === id) as Item));
  }
  update(
    _q: Queryable,
    shopId: string,
    itemId: string,
    change: { kind?: MemoryKind; content?: string; renewMonths?: number },
  ) {
    const i = this.items.find((x) => x.id === itemId && x.shopId === shopId);
    if (!i) return Promise.resolve(null);
    if (
      change.content !== undefined &&
      this.items.some((x) => x !== i && x.shopId === shopId && x.content === change.content)
    )
      return Promise.reject(dbError("23505"));
    if (change.kind !== undefined) i.kind = change.kind;
    if (change.content !== undefined) i.content = change.content;
    if (change.renewMonths !== undefined)
      i.expires_at = new Date(this.now() + change.renewMonths * MONTH_MS).toISOString();
    return Promise.resolve(this.out(i));
  }
  remove(_q: Queryable, shopId: string, itemId: string) {
    const i = this.items.find((x) => x.id === itemId && x.shopId === shopId);
    if (!i) return Promise.resolve(false);
    this.items = this.items.filter((x) => x !== i);
    return Promise.resolve(true);
  }
  purgeExpired(_q: Queryable, shopId: string, days: number) {
    const limit = this.now() - days * 24 * 3600 * 1000;
    const gone = this.items.filter(
      (i) => i.shopId === shopId && new Date(i.expires_at as string).getTime() < limit,
    );
    this.items = this.items.filter((i) => !gone.includes(i));
    return Promise.resolve(gone.length);
  }
}
