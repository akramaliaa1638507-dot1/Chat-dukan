import type {
  CatalogPageState,
  PublicCatalogPage,
  PublicCatalogQuery,
  PublicProduct,
  SetCatalogPageRequest,
} from "@chatdukan/shared";
import { SHOP_SLUG_PATTERN } from "@chatdukan/shared";
import { writeAudit } from "../../audit/audit-log.js";
import type { TxRunner } from "../../db/pool.js";
import { HttpError } from "../../problem.js";
import { CatalogPageNotActiveError } from "./repo.js";
import type { CatalogPageRepo, PublicCatalogRepo, PublicRow } from "./repo.js";

const unavailable = <T extends object>(): T =>
  new Proxy({} as T, {
    get: () => () =>
      Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured")),
  });

// ---------------------------------------------------------------- the public page

export interface PublicCatalogService {
  /** `slug` and `query` come from the visitor and are treated as untrusted. */
  page(slug: string, query: PublicCatalogQuery): Promise<PublicCatalogPage>;
}
export const unavailablePublicCatalogService: PublicCatalogService =
  unavailable<PublicCatalogService>();

/**
 * One answer for "no such page": a malformed slug, an unknown slug, a shop whose page is off and a shop that is not active all
 * look the same to the visitor (same status, same body), so nobody can use this route to find out which shops exist.
 */
const notFound = () => new HttpError(404, "not_found", "Not found");

/** Rows come ordered by product, then variant. Consecutive rows of one product become one product. */
export function groupRows(rows: readonly PublicRow[]): PublicProduct[] {
  const products: PublicProduct[] = [];
  for (const r of rows) {
    let product = products[products.length - 1];
    if (!product || product.id !== r.product_id) {
      product = {
        id: r.product_id,
        name: r.product_name,
        description: r.description,
        category_key: r.category_key,
        category_label: r.category_label,
        variants: [],
      };
      products.push(product);
    }
    product.variants.push({
      id: r.variant_id,
      name: r.variant_name,
      price_minor: r.price_minor,
      unit_code: r.unit_code,
      unit_name: r.unit_name,
      quantity_step: r.quantity_step,
      min_quantity: r.min_quantity,
      in_stock: r.in_stock,
    });
  }
  return products;
}

/**
 * Two transactions, on purpose. The first has no shop and no person: it only asks which shop the slug belongs to (a definer function
 * that answers only for an active shop with the page turned on). The second is a normal job transaction for THAT shop, so the product
 * tables are read under row level security with the shop id the database gave us, never one the visitor sent. Nothing is written.
 */
export function createPublicCatalogService(deps: {
  tx: TxRunner;
  repo: PublicCatalogRepo;
}): PublicCatalogService {
  const { tx, repo } = deps;
  return {
    async page(slug, query) {
      if (!SHOP_SLUG_PATTERN.test(slug)) throw notFound();
      const shop = await tx.inJobTx(null, (q) => repo.resolveShop(q, slug));
      if (!shop) throw notFound();
      return tx.inJobTx(shop.shop_id, async (q) => {
        const { rows, total } = await repo.listRows(q, shop.shop_id, {
          category: query.category ?? null,
          language: shop.language,
          limit: query.limit,
          offset: query.offset,
        });
        const categories = await repo.listCategories(q, shop.shop_id, shop.language);
        return {
          shop: { name: shop.name, slug, currency: shop.currency, language: shop.language },
          categories,
          products: groupRows(rows),
          total,
          limit: query.limit,
          offset: query.offset,
        };
      });
    },
  };
}

// ---------------------------------------------------------------- the merchant switch

export interface CatalogPageShop {
  id: string;
}

export interface CatalogPageService {
  get(userId: string, shop: CatalogPageShop): Promise<CatalogPageState>;
  set(
    userId: string,
    shop: CatalogPageShop,
    body: SetCatalogPageRequest,
    requestId?: string,
  ): Promise<CatalogPageState>;
}
export const unavailableCatalogPageService: CatalogPageService = unavailable<CatalogPageService>();

/**
 * Reading needs catalog.read, changing it catalog.write (both checked in the route). Turning the page on or off is ONE transaction:
 * the database function re-checks the member, the permission, the human actor and the shop status, changes the flag, and an audit entry
 * is written in the same transaction, only when the value really changed (a repeat of the same request writes nothing).
 */
export function createCatalogPageService(deps: {
  tx: TxRunner;
  repo: CatalogPageRepo;
}): CatalogPageService {
  const { tx, repo } = deps;
  const stateOf = (row: { slug: string; enabled: boolean; status: string }): CatalogPageState => ({
    enabled: row.enabled,
    slug: row.slug,
    can_enable: row.status === "active",
  });
  return {
    get: (userId, shop) =>
      tx.inShopTx(userId, shop.id, async (q) => {
        const row = await repo.load(q, shop.id);
        if (!row) throw new HttpError(404, "not_found", "Not found");
        return stateOf(row);
      }),

    async set(userId, shop, body, requestId) {
      try {
        return await tx.inShopTx(userId, shop.id, async (q) => {
          const previous = await repo.setEnabled(q, shop.id, body.enabled);
          if (previous !== body.enabled) {
            await writeAudit(q, {
              shopId: shop.id,
              actor: { type: "user", id: userId },
              action: body.enabled ? "catalog_page.enable" : "catalog_page.disable",
              entityType: "shop",
              entityId: shop.id,
              before: { enabled: previous },
              after: { enabled: body.enabled },
              ...(requestId ? { requestId } : {}),
            });
          }
          const row = await repo.load(q, shop.id);
          if (!row) throw new HttpError(404, "not_found", "Not found");
          return stateOf(row);
        });
      } catch (err) {
        if (err instanceof CatalogPageNotActiveError)
          throw new HttpError(409, "shop_not_active", "This shop cannot be changed right now");
        throw err;
      }
    },
  };
}
