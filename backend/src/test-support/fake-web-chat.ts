import { SHOP_SLUG_PATTERN } from "@chatdukan/shared";
import type { Queryable } from "../db/pool.js";
import { WebChatNotActiveError } from "../modules/web-chat/repo.js";
import type { WebChatPageRow, WebChatRepo, WebChatShopRow } from "../modules/web-chat/repo.js";
import type { FakePrivacyEnv } from "./fake-privacy.js";

export interface FakeChatShop {
  id: string;
  slug: string;
  name: string;
  language: string;
  status: "onboarding" | "active" | "suspended" | "closed";
  /** shops.web_chat_enabled: the switch. */
  enabled: boolean;
}

/**
 * In-memory stand-in for what migration 19 does, used only in tests. It keeps the rules the code relies on: the lookup answers only for a
 * well formed slug of an ACTIVE shop whose widget is on (private.public_web_chat_shop), and the switch refuses to turn on a shop that is not
 * active (private.set_web_chat_enabled, CD042). State lives in the privacy environment so a failed transaction rolls it back. It does NOT
 * test the SQL.
 */
export class FakeWebChat implements WebChatRepo {
  /** Calls of markDelivered, to see that a poll marks the replies of ONE conversation. */
  readonly delivered: { shopId: string; conversationId: string }[] = [];

  constructor(private readonly env: FakePrivacyEnv) {}

  get shops(): FakeChatShop[] {
    return (this.env.state["webChatShops"] ??= []) as FakeChatShop[];
  }

  seedShop(
    id: string,
    slug: string,
    o: Partial<Omit<FakeChatShop, "id" | "slug">> = {},
  ): FakeChatShop {
    const shop: FakeChatShop = {
      id,
      slug,
      name: o.name ?? slug,
      language: o.language ?? "ur",
      status: o.status ?? "active",
      enabled: o.enabled ?? false,
    };
    this.shops.push(shop);
    return shop;
  }

  shop(id: string): FakeChatShop {
    const s = this.shops.find((x) => x.id === id);
    if (!s) throw new Error(`fake shop ${id} not found`);
    return s;
  }

  resolveShop(_q: Queryable, slug: string): Promise<WebChatShopRow | null> {
    if (!SHOP_SLUG_PATTERN.test(slug)) return Promise.resolve(null);
    const s = this.shops.find((x) => x.slug === slug && x.enabled && x.status === "active");
    return Promise.resolve(s ? { shop_id: s.id, name: s.name, language: s.language } : null);
  }

  load(_q: Queryable, shopId: string): Promise<WebChatPageRow | null> {
    const s = this.shops.find((x) => x.id === shopId);
    return Promise.resolve(s ? { slug: s.slug, enabled: s.enabled, status: s.status } : null);
  }

  setEnabled(_q: Queryable, shopId: string, enabled: boolean): Promise<boolean> {
    const s = this.shop(shopId);
    if (enabled && s.status !== "active") return Promise.reject(new WebChatNotActiveError());
    const previous = s.enabled;
    s.enabled = enabled;
    return Promise.resolve(previous);
  }

  markDelivered(_q: Queryable, shopId: string, conversationId: string): Promise<void> {
    this.delivered.push({ shopId, conversationId });
    return Promise.resolve();
  }
}
