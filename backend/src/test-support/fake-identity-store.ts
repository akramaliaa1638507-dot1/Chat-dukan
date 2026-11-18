import { PERMISSIONS } from "@chatdukan/shared";
import type { Shop, ShopMembership } from "@chatdukan/shared";
import { HttpError } from "../problem.js";
import { SlugTakenError } from "../identity/store.js";
import type { AccountSecurity, IdentityStore, NewShop, Profile } from "../identity/store.js";

interface Row {
  userId: string;
  shop: Shop;
  roleKey: string;
  permissions: string[];
}

/**
 * In-memory stand-in for the PostgreSQL store, used only in tests. It mirrors the rules the SQL enforces
 * (membership decides access, disabled accounts cannot create shops, five-shop limit, unique slug),
 * but it does NOT test the SQL itself: that is what supabase/tests/isolation.sql is for.
 */
export class FakeIdentityStore implements IdentityStore {
  readonly disabled = new Set<string>();
  /** Users whose email is NOT confirmed (everyone else is confirmed). */
  readonly unverifiedEmail = new Set<string>();
  /** Users with a verified second factor. */
  readonly mfaUsers = new Set<string>();
  /** Number of getAccountSecurity calls, to prove the check runs on every request. */
  securityReads = 0;
  readonly rows: Row[] = [];
  readonly usedSlugs = new Set<string>();
  /** Shop ids read through getShopInScope, to prove the scoped path was used. */
  readonly scopedReads: string[] = [];
  private nextId = 1;

  addMembership(userId: string, shop: Shop, roleKey: string, permissions: readonly string[]): void {
    this.rows.push({ userId, shop, roleKey, permissions: [...permissions] });
    this.usedSlugs.add(shop.slug);
  }

  makeShop(id: string, name = "Shop"): Shop {
    return {
      id,
      name,
      slug: `${name.toLowerCase().replace(/\W+/g, "-")}-${id.slice(0, 6)}`,
      business_country: "PK",
      default_language: "ur",
      default_currency: "PKR",
      timezone: "Asia/Karachi",
      status: "onboarding",
    };
  }

  ensureProfile(userId: string): Promise<Profile> {
    return Promise.resolve({
      userId,
      displayName: null,
      locale: null,
      status: this.disabled.has(userId) ? "disabled" : "active",
    });
  }

  getAccountSecurity(userId: string): Promise<AccountSecurity> {
    this.securityReads += 1;
    return Promise.resolve({
      emailVerified: !this.unverifiedEmail.has(userId),
      mfaEnrolled: this.mfaUsers.has(userId),
    });
  }

  private toMembership(row: Row): ShopMembership {
    return { ...row.shop, role_key: row.roleKey, permissions: row.permissions };
  }

  listShops(userId: string): Promise<ShopMembership[]> {
    return Promise.resolve(
      this.rows.filter((r) => r.userId === userId).map((r) => this.toMembership(r)),
    );
  }

  getMembership(userId: string, shopId: string): Promise<ShopMembership | null> {
    const row = this.rows.find((r) => r.userId === userId && r.shop.id === shopId);
    return Promise.resolve(row ? this.toMembership(row) : null);
  }

  getShopInScope(userId: string, shopId: string): Promise<Shop | null> {
    this.scopedReads.push(shopId);
    const row = this.rows.find((r) => r.userId === userId && r.shop.id === shopId);
    return Promise.resolve(row ? row.shop : null);
  }

  /** Idempotency keys already used, per person. */
  readonly keys = new Map<string, string>();

  createShop(userId: string, input: NewShop, idempotencyKey?: string): Promise<ShopMembership> {
    if (idempotencyKey) {
      const seen = this.keys.get(`${userId}:${idempotencyKey}`);
      const row = seen
        ? this.rows.find((r) => r.userId === userId && r.shop.id === seen)
        : undefined;
      if (row) return Promise.resolve(this.toMembership(row));
    }
    if (this.disabled.has(userId))
      return Promise.reject(new HttpError(403, "account_disabled", "disabled"));
    if (this.rows.filter((r) => r.userId === userId && r.roleKey === "owner").length >= 5) {
      return Promise.reject(new HttpError(409, "shop_limit_reached", "limit"));
    }
    if (this.usedSlugs.has(input.slug)) return Promise.reject(new SlugTakenError());
    const id = `00000000-0000-4000-8000-${String(this.nextId++).padStart(12, "0")}`;
    const shop: Shop = {
      id,
      name: input.name,
      slug: input.slug,
      business_country: input.businessCountry,
      default_language: input.defaultLanguage,
      default_currency: input.defaultCurrency,
      timezone: input.timezone,
      status: "onboarding",
    };
    this.addMembership(userId, shop, "owner", PERMISSIONS);
    if (idempotencyKey) this.keys.set(`${userId}:${idempotencyKey}`, id);
    return this.getMembership(userId, id).then((m) => m as ShopMembership);
  }
}
