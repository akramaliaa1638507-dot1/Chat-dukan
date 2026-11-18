import type { AttributeDef } from "@chatdukan/shared";
import type { Queryable } from "../db/pool.js";
import { BatchExistsError } from "../modules/catalog/import-service.js";
import type { ImportBatchRepo, StoredBatch } from "../modules/catalog/import-service.js";
import { SkuTakenError } from "../modules/catalog/repo.js";
import type {
  CatalogRegistryRepo,
  CatalogRepo,
  CategoryRow,
  ListFilter,
  NewProduct,
  NewVariant,
  ProductPatch,
  ProductRow,
  SummaryRow,
  UnitRow,
  VariantPatch,
  VariantRow,
} from "../modules/catalog/repo.js";
import type { FakePrivacyEnv } from "./fake-privacy.js";

/** The seed of migration 10, written out for tests. A guard test (catalog.guard.test.ts) fails if the SQL and this list differ. */
export const SEED_UNITS: UnitRow[] = [
  { code: "piece", kind: "count", allows_fraction: false, name: "Piece" },
  { code: "pack", kind: "count", allows_fraction: false, name: "Pack" },
  { code: "dozen", kind: "count", allows_fraction: false, name: "Dozen" },
  { code: "kg", kind: "weight", allows_fraction: true, name: "Kilogram" },
  { code: "g", kind: "weight", allows_fraction: true, name: "Gram" },
  { code: "l", kind: "volume", allows_fraction: true, name: "Litre" },
  { code: "ml", kind: "volume", allows_fraction: true, name: "Millilitre" },
  { code: "m", kind: "length", allows_fraction: true, name: "Metre" },
];

export const SEED_CATEGORIES: CategoryRow[] = [
  {
    key: "general",
    parent_key: null,
    labels: { en: "General", ur: "عمومی" },
    default_unit: "piece",
    default_tracking: "none",
    status: "active",
  },
  {
    key: "clothing",
    parent_key: null,
    labels: { en: "Clothing", ur: "ملبوسات" },
    default_unit: "piece",
    default_tracking: "none",
    status: "active",
  },
  {
    key: "mobile_phones",
    parent_key: null,
    labels: { en: "Mobile phones", ur: "موبائل فون" },
    default_unit: "piece",
    default_tracking: "serial",
    status: "active",
  },
  {
    key: "grocery",
    parent_key: null,
    labels: { en: "Grocery", ur: "کریانہ" },
    default_unit: "kg",
    default_tracking: "none",
    status: "active",
  },
];

const def = (
  category: string,
  key: string,
  level: "product" | "variant",
  value_type: AttributeDef["value_type"],
  required: boolean,
  constraints: AttributeDef["constraints"],
  position: number,
): AttributeDef & { category: string } => ({
  category,
  key,
  level,
  value_type,
  required,
  constraints,
  position,
  labels: { en: key },
});
export const SEED_DEFS = [
  def("clothing", "brand", "product", "text", false, { max_length: 80 }, 1),
  def("clothing", "material", "product", "text", false, { max_length: 80 }, 2),
  def(
    "clothing",
    "size",
    "variant",
    "enum",
    true,
    { options: ["XS", "S", "M", "L", "XL", "XXL"] },
    1,
  ),
  def("clothing", "color", "variant", "text", true, { max_length: 40 }, 2),
  def("mobile_phones", "brand", "product", "text", true, { max_length: 60 }, 1),
  def("mobile_phones", "model", "product", "text", true, { max_length: 80 }, 2),
  def("mobile_phones", "storage_gb", "variant", "integer", true, { min: 1, max: 4096 }, 1),
  def("mobile_phones", "color", "variant", "text", false, { max_length: 40 }, 2),
  def(
    "mobile_phones",
    "condition",
    "variant",
    "enum",
    true,
    { options: ["new", "used", "refurbished"] },
    3,
  ),
  def("grocery", "brand", "product", "text", false, { max_length: 80 }, 1),
  def("grocery", "origin", "variant", "text", false, { max_length: 60 }, 1),
  def("grocery", "shelf_life_days", "variant", "integer", false, { min: 1, max: 3650 }, 2),
];

export class FakeCatalogRegistry implements CatalogRegistryRepo {
  categories: CategoryRow[] = structuredClone(SEED_CATEGORIES);
  defs = structuredClone(SEED_DEFS);

  listUnits(): Promise<UnitRow[]> {
    return Promise.resolve(structuredClone(SEED_UNITS));
  }
  getUnit(_q: Queryable, code: string): Promise<UnitRow | null> {
    return Promise.resolve(SEED_UNITS.find((u) => u.code === code) ?? null);
  }
  listCategories(
    _q: Queryable,
    f: { search?: string; parentKey?: string; limit: number; offset: number },
  ): Promise<{ rows: CategoryRow[]; total: number }> {
    let rows = this.categories.filter((c) => c.status === "active");
    if (f.parentKey) rows = rows.filter((c) => c.parent_key === f.parentKey);
    if (f.search)
      rows = rows.filter(
        (c) =>
          c.key.includes(f.search!.toLowerCase()) ||
          (c.labels["en"] ?? "").toLowerCase().includes(f.search!.toLowerCase()),
      );
    rows = [...rows].sort((a, b) => a.key.localeCompare(b.key));
    return Promise.resolve({
      rows: structuredClone(rows.slice(f.offset, f.offset + f.limit)),
      total: rows.length,
    });
  }
  getCategory(_q: Queryable, key: string): Promise<CategoryRow | null> {
    return Promise.resolve(structuredClone(this.categories.find((c) => c.key === key) ?? null));
  }
  attributeDefs(_q: Queryable, key: string): Promise<AttributeDef[]> {
    const chain: string[] = [];
    for (let k: string | null = key, depth = 0; k && depth < 8; depth += 1) {
      chain.push(k);
      k = this.categories.find((c) => c.key === k)?.parent_key ?? null;
    }
    const picked = new Map<string, AttributeDef>();
    for (const cat of chain) {
      for (const { category, ...d } of this.defs)
        if (category === cat && !picked.has(`${d.level}:${d.key}`))
          picked.set(`${d.level}:${d.key}`, structuredClone(d));
    }
    return Promise.resolve(
      [...picked.values()].sort(
        (a, b) =>
          a.level.localeCompare(b.level) || a.position - b.position || a.key.localeCompare(b.key),
      ),
    );
  }
}

interface Store {
  products: (ProductRow & { shop_id: string })[];
  variants: (VariantRow & { shop_id: string })[];
  counter: number;
}

/** In-memory catalog for tests. State lives in FakePrivacyEnv.state (rolled back with the transaction). */
export class FakeCatalogRepo implements CatalogRepo {
  constructor(private readonly env: FakePrivacyEnv) {}

  get store(): Store {
    return (this.env.state["catalog"] ??= { products: [], variants: [], counter: 0 }) as Store;
  }
  private newId(): string {
    this.store.counter += 1;
    return `00000000-0000-4000-8000-${String(this.store.counter).padStart(12, "0")}`;
  }

  /** Test helper: puts a product with a chosen id into a shop (the HTTP isolation matrix needs the same id in two shops). */
  seed(shopId: string, id: string, name: string, price = 1000): void {
    this.store.products.push({
      id,
      shop_id: shopId,
      name,
      description: null,
      category_key: "general",
      attributes: {},
      status: "active",
      created_at: "2026-11-06T10:00:00.000Z",
      updated_at: "2026-11-06T10:00:00.000Z",
    });
    this.store.variants.push({
      id: this.newId(),
      shop_id: shopId,
      product_id: id,
      name: "Standard",
      sku: null,
      price_minor: price,
      unit_code: "piece",
      quantity_step: 1,
      min_quantity: 1,
      tracking: "none",
      attributes: {},
      status: "active",
      position: 0,
    });
  }

  listProducts(
    _q: Queryable,
    shopId: string,
    f: ListFilter,
  ): Promise<{ rows: SummaryRow[]; total: number }> {
    let ps = this.store.products.filter((p) => p.shop_id === shopId);
    if (f.status) ps = ps.filter((p) => p.status === f.status);
    if (f.categoryKey) ps = ps.filter((p) => p.category_key === f.categoryKey);
    if (f.search) ps = ps.filter((p) => p.name.toLowerCase().includes(f.search!.toLowerCase()));
    ps = [...ps].reverse();
    const rows = ps.slice(f.offset, f.offset + f.limit).map((p) => {
      const vs = this.store.variants.filter(
        (v) => v.shop_id === shopId && v.product_id === p.id && v.status === "active",
      );
      const prices = vs.map((v) => v.price_minor);
      return {
        id: p.id,
        name: p.name,
        category_key: p.category_key,
        status: p.status,
        updated_at: p.updated_at,
        active_variant_count: vs.length,
        price_min_minor: prices.length ? Math.min(...prices) : null,
        price_max_minor: prices.length ? Math.max(...prices) : null,
      };
    });
    return Promise.resolve({ rows, total: ps.length });
  }
  countOpenProducts(_q: Queryable, shopId: string): Promise<number> {
    return Promise.resolve(
      this.store.products.filter((p) => p.shop_id === shopId && p.status !== "archived").length,
    );
  }
  insertProduct(
    _q: Queryable,
    shopId: string,
    _userId: string,
    p: NewProduct,
  ): Promise<ProductRow> {
    const row = {
      id: this.newId(),
      shop_id: shopId,
      name: p.name,
      description: p.description,
      category_key: p.categoryKey,
      attributes: structuredClone(p.attributes),
      status: p.status,
      created_at: "2026-11-06T10:00:00.000Z",
      updated_at: "2026-11-06T10:00:00.000Z",
    };
    this.store.products.push(row);
    return Promise.resolve(this.strip(row));
  }
  private strip(p: ProductRow & { shop_id: string }): ProductRow {
    const { shop_id: _s, ...rest } = p;
    return structuredClone(rest);
  }
  getProduct(_q: Queryable, shopId: string, productId: string): Promise<ProductRow | null> {
    const p = this.store.products.find((x) => x.shop_id === shopId && x.id === productId);
    return Promise.resolve(p ? this.strip(p) : null);
  }
  lockProduct(q: Queryable, shopId: string, productId: string): Promise<ProductRow | null> {
    return this.getProduct(q, shopId, productId);
  }
  updateProduct(
    _q: Queryable,
    shopId: string,
    _userId: string,
    productId: string,
    patch: ProductPatch,
  ): Promise<ProductRow> {
    const p = this.store.products.find((x) => x.shop_id === shopId && x.id === productId);
    if (!p) return Promise.reject(new Error("product vanished"));
    Object.assign(p, structuredClone(patch), { updated_at: "2026-11-06T11:00:00.000Z" });
    return Promise.resolve(this.strip(p));
  }
  listVariants(_q: Queryable, shopId: string, productId: string): Promise<VariantRow[]> {
    const vs = this.store.variants
      .filter((v) => v.shop_id === shopId && v.product_id === productId)
      .sort((a, b) => a.position - b.position);
    return Promise.resolve(vs.map((v) => this.stripV(v)));
  }
  private stripV(v: VariantRow & { shop_id: string }): VariantRow {
    const { shop_id: _s, ...rest } = v;
    return structuredClone(rest);
  }
  findExistingSkus(
    _q: Queryable,
    shopId: string,
    skusLower: readonly string[],
  ): Promise<Set<string>> {
    const wanted = new Set(skusLower);
    return Promise.resolve(
      new Set(
        this.store.variants
          .filter((v) => v.shop_id === shopId && v.sku !== null && wanted.has(v.sku.toLowerCase()))
          .map((v) => (v.sku as string).toLowerCase()),
      ),
    );
  }
  private skuTaken(shopId: string, sku: string | null | undefined, exceptId?: string): boolean {
    if (!sku) return false;
    return this.store.variants.some(
      (v) =>
        v.shop_id === shopId && v.id !== exceptId && v.sku?.toLowerCase() === sku.toLowerCase(),
    );
  }
  insertVariant(
    _q: Queryable,
    shopId: string,
    _userId: string,
    productId: string,
    v: NewVariant,
  ): Promise<VariantRow> {
    if (this.skuTaken(shopId, v.sku)) return Promise.reject(new SkuTakenError());
    const row = {
      id: this.newId(),
      shop_id: shopId,
      product_id: productId,
      status: "active" as const,
      ...structuredClone(v),
    };
    this.store.variants.push(row);
    return Promise.resolve(this.stripV(row));
  }
  updateVariant(
    _q: Queryable,
    shopId: string,
    _userId: string,
    productId: string,
    variantId: string,
    patch: VariantPatch,
  ): Promise<VariantRow | null> {
    const v = this.store.variants.find(
      (x) => x.shop_id === shopId && x.product_id === productId && x.id === variantId,
    );
    if (!v) return Promise.resolve(null);
    if (patch.sku !== undefined && this.skuTaken(shopId, patch.sku, variantId))
      return Promise.reject(new SkuTakenError());
    Object.assign(v, structuredClone(patch));
    return Promise.resolve(this.stripV(v));
  }
}

/** In-memory import batch records. State lives in FakePrivacyEnv.state so it is rolled back with the transaction. */
export class FakeImportBatchRepo implements ImportBatchRepo {
  constructor(private readonly env: FakePrivacyEnv) {}
  /** Test switch: pretend the first lookup finds nothing even though the record exists (two requests racing). */
  hideNextLookup = false;

  private get records(): Map<string, StoredBatch> {
    return (this.env.state["importBatches"] ??= new Map<string, StoredBatch>()) as Map<
      string,
      StoredBatch
    >;
  }
  private key(shopId: string, importId: string, batchNo: number): string {
    return `${shopId}|${importId}|${batchNo}`;
  }
  count(): number {
    return this.records.size;
  }
  getBatch(
    _q: Queryable,
    shopId: string,
    importId: string,
    batchNo: number,
  ): Promise<StoredBatch | null> {
    if (this.hideNextLookup) {
      this.hideNextLookup = false;
      return Promise.resolve(null);
    }
    const b = this.records.get(this.key(shopId, importId, batchNo));
    return Promise.resolve(b ? structuredClone(b) : null);
  }
  insertBatch(
    _q: Queryable,
    shopId: string,
    _userId: string,
    importId: string,
    batchNo: number,
    _fileName: string | null,
    b: StoredBatch,
  ): Promise<void> {
    const k = this.key(shopId, importId, batchNo);
    if (this.records.has(k)) return Promise.reject(new BatchExistsError());
    this.records.set(k, structuredClone(b));
    return Promise.resolve();
  }
}
