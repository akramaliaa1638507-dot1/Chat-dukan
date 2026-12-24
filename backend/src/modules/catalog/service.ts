import { PRODUCT_LIMITS, normalizeAttributes, validateAttributes } from "@chatdukan/shared";
import type {
  AttributeError,
  AttributeValues,
  CategoryDetail,
  CategoryList,
  CatalogUnit,
  CreateProductRequest,
  CreateVariantRequest,
  ListCategoriesQuery,
  ListProductsQuery,
  Product,
  ProductPage,
  UpdateProductRequest,
  UpdateVariantRequest,
  Variant,
} from "@chatdukan/shared";
import { writeAudit } from "../../audit/audit-log.js";
import type { Queryable, TxRunner } from "../../db/pool.js";
import { HttpError } from "../../problem.js";
import { SkuTakenError } from "./repo.js";
import { checkQuantityRules, createCatalogValidators, fail } from "./validators.js";
export { checkQuantityRules } from "./validators.js";
import type { CatalogRegistryRepo, CatalogRepo, ProductRow, VariantRow } from "./repo.js";

/** Facts about the shop, from the verified membership (never from the client). */
export interface CatalogShop {
  id: string;
  currency: string;
}

export interface CatalogService {
  list(userId: string, shop: CatalogShop, query: ListProductsQuery): Promise<ProductPage>;
  get(userId: string, shop: CatalogShop, productId: string): Promise<Product>;
  create(
    userId: string,
    shop: CatalogShop,
    body: CreateProductRequest,
    requestId?: string,
  ): Promise<Product>;
  update(
    userId: string,
    shop: CatalogShop,
    productId: string,
    body: UpdateProductRequest,
    requestId?: string,
  ): Promise<Product>;
  addVariant(
    userId: string,
    shop: CatalogShop,
    productId: string,
    body: CreateVariantRequest,
    requestId?: string,
  ): Promise<Product>;
  updateVariant(
    userId: string,
    shop: CatalogShop,
    productId: string,
    variantId: string,
    body: UpdateVariantRequest,
    requestId?: string,
  ): Promise<Product>;
}

/** Reference data for screens: units, categories and the attribute definitions of a category. Same for every shop. */
export interface CatalogRegistryService {
  units(userId: string): Promise<CatalogUnit[]>;
  categories(userId: string, query: ListCategoriesQuery): Promise<CategoryList>;
  category(userId: string, key: string): Promise<CategoryDetail>;
}

const unavailable = <T extends object>(): T =>
  new Proxy({} as T, {
    get: () => () =>
      Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured")),
  });
export const unavailableCatalogService: CatalogService = unavailable<CatalogService>();
export const unavailableCatalogRegistryService: CatalogRegistryService =
  unavailable<CatalogRegistryService>();

export function toVariant(v: VariantRow, currency: string): Variant {
  return { ...v, currency };
}

export function toProduct(p: ProductRow, variants: VariantRow[], currency: string): Product {
  return { ...p, variants: variants.map((v) => toVariant(v, currency)) };
}

export function createCatalogService(deps: {
  tx: TxRunner;
  repo: CatalogRepo;
  registry: CatalogRegistryRepo;
}): CatalogService {
  const { tx, repo, registry } = deps;

  const { resolveCategory, prepareVariant } = createCatalogValidators(registry);

  async function full(q: Queryable, shop: CatalogShop, productId: string): Promise<Product> {
    const p = await repo.getProduct(q, shop.id, productId);
    if (!p) throw new HttpError(404, "product_not_found", "Product not found");
    return toProduct(p, await repo.listVariants(q, shop.id, productId), shop.currency);
  }

  const notFound = () => new HttpError(404, "product_not_found", "Product not found");
  const skuTaken = () => new HttpError(409, "sku_taken", "This SKU is already used in your shop");

  return {
    list: (userId, shop, query) =>
      tx.inShopTx(userId, shop.id, async (q) => {
        const { rows, total } = await repo.listProducts(q, shop.id, {
          ...(query.status ? { status: query.status } : {}),
          ...(query.category_key ? { categoryKey: query.category_key } : {}),
          ...(query.q ? { search: query.q } : {}),
          limit: query.limit,
          offset: query.offset,
        });
        return {
          products: rows.map((r) => ({ ...r, currency: shop.currency })),
          total,
          limit: query.limit,
          offset: query.offset,
        };
      }),

    get: (userId, shop, productId) => tx.inShopTx(userId, shop.id, (q) => full(q, shop, productId)),

    async create(userId, shop, body, requestId) {
      const skus = body.variants
        .map((v) => v.sku?.toLowerCase())
        .filter((s): s is string => s !== undefined);
      if (new Set(skus).size !== skus.length) {
        fail([{ path: "variants", message: "The same SKU is used twice in this request" }]);
      }
      try {
        return await tx.inShopTx(userId, shop.id, async (q) => {
          const status = body.status ?? "active";
          const strict = status === "active";
          const r = await resolveCategory(q, body.category_key ?? "general");
          const productErrors = validateAttributes(r.defs, "product", body.attributes ?? {}, {
            strict,
          });
          if (productErrors.length > 0) fail(productErrors);
          const variants = [];
          for (const [i, v] of body.variants.entries())
            variants.push(await prepareVariant(q, r, v, strict, `variants.${i}`));

          if ((await repo.countOpenProducts(q, shop.id)) >= PRODUCT_LIMITS.maxProducts) {
            throw new HttpError(409, "product_limit", "This shop reached its product limit");
          }
          const product = await repo.insertProduct(q, shop.id, userId, {
            name: body.name,
            description: body.description ?? null,
            categoryKey: r.category.key,
            attributes: normalizeAttributes(body.attributes ?? {}),
            status,
          });
          const rows: VariantRow[] = [];
          for (const [i, v] of variants.entries())
            rows.push(
              await repo.insertVariant(q, shop.id, userId, product.id, { ...v, position: i }),
            );

          await writeAudit(q, {
            shopId: shop.id,
            actor: { type: "user", id: userId },
            action: "product.create",
            entityType: "product",
            entityId: product.id,
            after: {
              name: product.name,
              category_key: product.category_key,
              status: product.status,
              variants: rows.length,
            },
            ...(requestId ? { requestId } : {}),
          });
          return toProduct(product, rows, shop.currency);
        });
      } catch (err) {
        if (err instanceof SkuTakenError) throw skuTaken();
        throw err;
      }
    },

    async update(userId, shop, productId, body, requestId) {
      return tx.inShopTx(userId, shop.id, async (q) => {
        const current = await repo.lockProduct(q, shop.id, productId);
        if (!current) throw notFound();
        const variants = await repo.listVariants(q, shop.id, productId);

        const nextStatus = body.status ?? current.status;
        const categoryChanges =
          body.category_key !== undefined && body.category_key !== current.category_key;
        if (categoryChanges && current.status !== "draft") {
          throw new HttpError(
            409,
            "category_locked",
            "The category can only be changed while the product is a draft",
          );
        }
        const r = await resolveCategory(
          q,
          categoryChanges ? (body.category_key as string) : current.category_key,
        );
        const attrs: AttributeValues = body.attributes ?? current.attributes;
        const strict = nextStatus === "active";

        // Becoming active (or staying active with new attributes) needs complete attributes and a variant to sell.
        const errors: AttributeError[] = [];
        if (
          body.attributes !== undefined ||
          categoryChanges ||
          (strict && current.status !== "active")
        ) {
          errors.push(...validateAttributes(r.defs, "product", attrs, { strict }));
        }
        if (categoryChanges || (strict && current.status !== "active")) {
          for (const [i, v] of variants.entries()) {
            if (v.status === "archived" && !categoryChanges) continue;
            errors.push(
              ...validateAttributes(r.defs, "variant", v.attributes, {
                strict: strict && v.status === "active",
                pathPrefix: `variants.${i}.attributes`,
              }),
            );
          }
        }
        if (errors.length > 0) fail(errors);
        if (nextStatus === "active" && !variants.some((v) => v.status === "active")) {
          throw new HttpError(
            409,
            "no_active_variant",
            "Add an active variant before offering this product",
          );
        }

        const patch = {
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.description !== undefined ? { description: body.description } : {}),
          ...(categoryChanges ? { category_key: body.category_key as string } : {}),
          ...(body.attributes !== undefined
            ? { attributes: normalizeAttributes(body.attributes) }
            : {}),
          ...(body.status !== undefined ? { status: body.status } : {}),
        };
        const updated = await repo.updateProduct(q, shop.id, userId, productId, patch);
        const changed = Object.keys(patch) as (keyof typeof patch)[];
        await writeAudit(q, {
          shopId: shop.id,
          actor: { type: "user", id: userId },
          action: "product.update",
          entityType: "product",
          entityId: productId,
          before: Object.fromEntries(changed.map((k) => [k, current[k]])),
          after: Object.fromEntries(changed.map((k) => [k, updated[k]])),
          ...(requestId ? { requestId } : {}),
        });
        return toProduct(updated, variants, shop.currency);
      });
    },

    async addVariant(userId, shop, productId, body, requestId) {
      try {
        return await tx.inShopTx(userId, shop.id, async (q) => {
          const product = await repo.lockProduct(q, shop.id, productId);
          if (!product) throw notFound();
          if (product.status === "archived")
            throw new HttpError(
              409,
              "product_archived",
              "Archived products cannot get new variants",
            );
          const existing = await repo.listVariants(q, shop.id, productId);
          if (existing.length >= PRODUCT_LIMITS.maxVariantsPerProduct)
            throw new HttpError(409, "variant_limit", "This product reached its variant limit");

          const r = await resolveCategory(q, product.category_key);
          const v = await prepareVariant(q, r, body, product.status === "active", "");
          const position = existing.reduce((m, x) => Math.max(m, x.position), -1) + 1;
          const row = await repo.insertVariant(q, shop.id, userId, productId, {
            ...v,
            position: Math.min(position, 1000),
          });
          await writeAudit(q, {
            shopId: shop.id,
            actor: { type: "user", id: userId },
            action: "product.variant.add",
            entityType: "product",
            entityId: productId,
            after: {
              variant_id: row.id,
              name: row.name,
              sku: row.sku,
              price_minor: row.price_minor,
              unit_code: row.unit_code,
            },
            ...(requestId ? { requestId } : {}),
          });
          return toProduct(product, [...existing, row], shop.currency);
        });
      } catch (err) {
        if (err instanceof SkuTakenError) throw skuTaken();
        throw err;
      }
    },

    async updateVariant(userId, shop, productId, variantId, body, requestId) {
      try {
        return await tx.inShopTx(userId, shop.id, async (q) => {
          const product = await repo.lockProduct(q, shop.id, productId);
          if (!product) throw notFound();
          if (product.status === "archived")
            throw new HttpError(409, "product_archived", "Archived products cannot be changed");
          const variants = await repo.listVariants(q, shop.id, productId);
          const current = variants.find((v) => v.id === variantId);
          if (!current) throw new HttpError(404, "variant_not_found", "Variant not found");

          const nextStatus = body.status ?? current.status;
          if (
            current.status === "active" &&
            nextStatus === "archived" &&
            product.status === "active" &&
            variants.filter((v) => v.status === "active").length === 1
          ) {
            throw new HttpError(
              409,
              "last_variant",
              "An offered product needs at least one active variant",
            );
          }

          const merged = {
            name: body.name ?? current.name,
            sku: body.sku === undefined ? current.sku : body.sku,
            price_minor: body.price_minor ?? current.price_minor,
            unit_code: body.unit_code ?? current.unit_code,
            quantity_step: body.quantity_step ?? current.quantity_step,
            min_quantity: body.min_quantity ?? current.min_quantity,
            tracking: body.tracking ?? current.tracking,
            attributes: body.attributes ?? current.attributes,
          };
          const r = await resolveCategory(q, product.category_key);
          const touched =
            body.unit_code !== undefined ||
            body.quantity_step !== undefined ||
            body.min_quantity !== undefined ||
            body.attributes !== undefined ||
            (body.status === "active" && current.status !== "active");
          if (touched) {
            const strict = product.status === "active" && nextStatus === "active";
            const errors = [
              ...checkQuantityRules(
                await registry.getUnit(q, merged.unit_code),
                merged.quantity_step,
                merged.min_quantity,
              ),
              ...validateAttributes(r.defs, "variant", merged.attributes, { strict }),
            ];
            if (errors.length > 0) fail(errors);
          }

          const patch = {
            ...(body.name !== undefined ? { name: body.name } : {}),
            ...(body.sku !== undefined ? { sku: body.sku } : {}),
            ...(body.price_minor !== undefined ? { price_minor: body.price_minor } : {}),
            ...(body.unit_code !== undefined ? { unit_code: body.unit_code } : {}),
            ...(body.quantity_step !== undefined ? { quantity_step: body.quantity_step } : {}),
            ...(body.min_quantity !== undefined ? { min_quantity: body.min_quantity } : {}),
            ...(body.tracking !== undefined ? { tracking: body.tracking } : {}),
            ...(body.attributes !== undefined
              ? { attributes: normalizeAttributes(body.attributes) }
              : {}),
            ...(body.status !== undefined ? { status: body.status } : {}),
          };
          const updated = await repo.updateVariant(q, shop.id, userId, productId, variantId, patch);
          if (!updated) throw new HttpError(404, "variant_not_found", "Variant not found");
          const changed = Object.keys(patch) as (keyof typeof patch)[];
          await writeAudit(q, {
            shopId: shop.id,
            actor: { type: "user", id: userId },
            action: "product.variant.update",
            entityType: "product",
            entityId: productId,
            before: {
              variant_id: variantId,
              ...Object.fromEntries(changed.map((k) => [k, current[k]])),
            },
            after: {
              variant_id: variantId,
              ...Object.fromEntries(changed.map((k) => [k, updated[k]])),
            },
            ...(requestId ? { requestId } : {}),
          });
          return toProduct(
            product,
            variants.map((v) => (v.id === variantId ? updated : v)),
            shop.currency,
          );
        });
      } catch (err) {
        if (err instanceof SkuTakenError) throw skuTaken();
        throw err;
      }
    },
  };
}

export function createCatalogRegistryService(deps: {
  tx: TxRunner;
  registry: CatalogRegistryRepo;
}): CatalogRegistryService {
  const { tx, registry } = deps;
  return {
    units: (userId) => tx.inUserTx(userId, (q) => registry.listUnits(q)),
    categories: (userId, query) =>
      tx.inUserTx(userId, async (q) => {
        const { rows, total } = await registry.listCategories(q, {
          ...(query.q ? { search: query.q } : {}),
          ...(query.parent_key ? { parentKey: query.parent_key } : {}),
          limit: query.limit,
          offset: query.offset,
        });
        return {
          categories: rows.map(({ status: _s, ...c }) => c),
          total,
          limit: query.limit,
          offset: query.offset,
        };
      }),
    category: (userId, key) =>
      tx.inUserTx(userId, async (q) => {
        const c = await registry.getCategory(q, key);
        if (!c || c.status !== "active")
          throw new HttpError(404, "category_not_found", "Category not found");
        const { status: _s, ...rest } = c;
        return { ...rest, attributes: await registry.attributeDefs(q, key) };
      }),
  };
}
