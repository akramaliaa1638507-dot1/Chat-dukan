import { SHOP_SLUG_PATTERN } from "@chatdukan/shared";
import type { Queryable } from "../db/pool.js";
import { CatalogPageNotActiveError } from "../modules/public-catalog/repo.js";
import type {
  CatalogPageRepo,
  CatalogPageRow,
  PublicCatalogRepo,
  PublicListFilter,
  PublicRow,
  PublicShopRow,
} from "../modules/public-catalog/repo.js";
import type { FakePrivacyEnv } from "./fake-privacy.js";

export interface FakeShop {
  id: string;
  slug: string;
  name: string;
  currency: string;
  language: string;
  status: "onboarding" | "active" | "suspended" | "closed";
  /** shops.catalog_enabled: the switch. */
  enabled: boolean;
}
export interface FakeVariant {
  id: string;
  name: string;
  price_minor: number;
  unit_code: string;
  unit_name: string;
  quantity_step: number;
  min_quantity: number;
  status: "active" | "archived";
  position: number;
  /** Fields a visitor must NEVER see. The tests plant recognizable values here and look for them in the answer. */
  sku: string | null;
  on_hand: number | null;
  reserved: number;
}
export interface FakeProduct {
  shop_id: string;
  id: string;
  name: string;
  description: string | null;
  category_key: string;
  status: "draft" | "active" | "archived";
  created_at: string;
  created_by: string | null;
  attributes: Record<string, unknown>;
  variants: FakeVariant[];
}
interface Store {
  shops: FakeShop[];
  products: FakeProduct[];
  labels: Record<string, Record<string, string>>;
}

const DEFAULT_LABELS: Store["labels"] = {
  general: { en: "General", ur: "عمومی" },
  clothing: { en: "Clothing", ur: "ملبوسات" },
  grocery: { en: "Grocery", ur: "کریانہ" },
};

/**
 * In-memory stand-in for what migration 14 and the product tables do for the public page and for the merchant switch, used only
 * in tests. It keeps the rules the code relies on: the lookup answers only for a well formed slug of an ACTIVE shop whose page is on
 * (private.public_catalog_shop), the switch refuses to turn on a shop that is not active (private.set_catalog_enabled, CD042), the
 * offered rule (active product with an active variant), and in stock = (on_hand - reserved) >= minimum, with no level row meaning
 * not in stock. State lives in the privacy environment so a failed transaction rolls it back. It does NOT test the SQL.
 */
export class FakeCatalogPublishing implements PublicCatalogRepo, CatalogPageRepo {
  constructor(private readonly env: FakePrivacyEnv) {}

  get store(): Store {
    return (this.env.state["publicCatalog"] ??= {
      shops: [],
      products: [],
      labels: DEFAULT_LABELS,
    }) as Store;
  }

  seedShop(id: string, slug: string, o: Partial<Omit<FakeShop, "id" | "slug">> = {}): FakeShop {
    const shop: FakeShop = {
      id,
      slug,
      name: o.name ?? slug,
      currency: o.currency ?? "PKR",
      language: o.language ?? "ur",
      status: o.status ?? "active",
      enabled: o.enabled ?? false,
    };
    this.store.shops.push(shop);
    return shop;
  }

  seedProduct(
    shopId: string,
    id: string,
    o: Partial<Omit<FakeProduct, "shop_id" | "id" | "variants">> & {
      variants?: Partial<FakeVariant>[];
    } = {},
  ): FakeProduct {
    const n = this.store.products.length + 1;
    const product: FakeProduct = {
      shop_id: shopId,
      id,
      name: o.name ?? `Product ${n}`,
      description: o.description ?? null,
      category_key: o.category_key ?? "general",
      status: o.status ?? "active",
      created_at: o.created_at ?? new Date(Date.UTC(2026, 10, 1, 10, 0, n)).toISOString(),
      created_by: o.created_by ?? "99999999-9999-4999-8999-999999999999",
      attributes: o.attributes ?? { brand: "SECRET-BRAND" },
      variants: (o.variants ?? [{}]).map((v, i) => ({
        id: v.id ?? `00000000-0000-4000-a000-${String(n * 100 + i).padStart(12, "0")}`,
        name: v.name ?? `Variant ${i + 1}`,
        price_minor: v.price_minor ?? 100_000,
        unit_code: v.unit_code ?? "piece",
        unit_name: v.unit_name ?? "Piece",
        quantity_step: v.quantity_step ?? 1,
        min_quantity: v.min_quantity ?? 1,
        status: v.status ?? "active",
        position: v.position ?? i,
        sku: v.sku === undefined ? `SKU-SECRET-${n}-${i}` : v.sku,
        on_hand: v.on_hand === undefined ? null : v.on_hand,
        reserved: v.reserved ?? 0,
      })),
    };
    this.store.products.push(product);
    return product;
  }

  shop(id: string): FakeShop {
    const s = this.store.shops.find((x) => x.id === id);
    if (!s) throw new Error(`fake shop ${id} not found`);
    return s;
  }

  // ---------------------------------------------------------------- PublicCatalogRepo

  resolveShop(_q: Queryable, slug: string): Promise<PublicShopRow | null> {
    if (!SHOP_SLUG_PATTERN.test(slug)) return Promise.resolve(null);
    const s = this.store.shops.find((x) => x.slug === slug && x.enabled && x.status === "active");
    return Promise.resolve(
      s ? { shop_id: s.id, name: s.name, currency: s.currency, language: s.language } : null,
    );
  }

  private offered(shopId: string, category: string | null): FakeProduct[] {
    return this.store.products
      .filter(
        (p) =>
          p.shop_id === shopId &&
          p.status === "active" &&
          (category === null || p.category_key === category) &&
          p.variants.some((v) => v.status === "active"),
      )
      .sort((a, b) =>
        a.created_at === b.created_at
          ? a.id < b.id
            ? -1
            : 1
          : a.created_at < b.created_at
            ? 1
            : -1,
      );
  }

  private label(key: string, language: string): string {
    const l = this.store.labels[key];
    return l?.[language] ?? l?.["en"] ?? key;
  }

  listRows(
    _q: Queryable,
    shopId: string,
    f: PublicListFilter,
  ): Promise<{ rows: PublicRow[]; total: number }> {
    const all = this.offered(shopId, f.category);
    const rows: PublicRow[] = [];
    for (const p of all.slice(f.offset, f.offset + f.limit)) {
      for (const v of [...p.variants]
        .filter((x) => x.status === "active")
        .sort((a, b) => a.position - b.position)) {
        const available = v.on_hand === null ? 0 : v.on_hand - v.reserved;
        rows.push({
          product_id: p.id,
          product_name: p.name,
          description: p.description,
          category_key: p.category_key,
          category_label: this.label(p.category_key, f.language),
          variant_id: v.id,
          variant_name: v.name,
          price_minor: v.price_minor,
          unit_code: v.unit_code,
          unit_name: v.unit_name,
          quantity_step: v.quantity_step,
          min_quantity: v.min_quantity,
          in_stock: available >= v.min_quantity,
        });
      }
    }
    return Promise.resolve({ rows, total: all.length });
  }

  listCategories(
    _q: Queryable,
    shopId: string,
    language: string,
  ): Promise<{ key: string; label: string }[]> {
    const keys = [...new Set(this.offered(shopId, null).map((p) => p.category_key))];
    return Promise.resolve(
      keys
        .map((key) => ({ key, label: this.label(key, language) }))
        .sort((a, b) =>
          a.label === b.label ? (a.key < b.key ? -1 : 1) : a.label < b.label ? -1 : 1,
        ),
    );
  }

  // ---------------------------------------------------------------- CatalogPageRepo

  load(_q: Queryable, shopId: string): Promise<CatalogPageRow | null> {
    const s = this.store.shops.find((x) => x.id === shopId);
    return Promise.resolve(s ? { slug: s.slug, enabled: s.enabled, status: s.status } : null);
  }

  setEnabled(_q: Queryable, shopId: string, enabled: boolean): Promise<boolean> {
    const s = this.store.shops.find((x) => x.id === shopId);
    if (!s) return Promise.reject(new Error("fake shop not found"));
    if (enabled && s.status !== "active") return Promise.reject(new CatalogPageNotActiveError());
    const previous = s.enabled;
    s.enabled = enabled;
    return Promise.resolve(previous);
  }
}
