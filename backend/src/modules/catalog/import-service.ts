import { IMPORT_LIMITS, PRODUCT_LIMITS } from "@chatdukan/shared";
import type {
  ImportError,
  ImportProductOutcome,
  ImportProductsRequest,
  ImportResult,
} from "@chatdukan/shared";
import { writeAudit } from "../../audit/audit-log.js";
import type { Queryable, TxRunner } from "../../db/pool.js";
import { HttpError } from "../../problem.js";
import { planImport } from "./import-plan.js";
import type { CatalogRegistryRepo, CatalogRepo } from "./repo.js";
import { SkuTakenError } from "./repo.js";
import type { CatalogShop } from "./service.js";
import { fail } from "./validators.js";

// ---------------------------------------------------------------- batch records (idempotency and history)

export interface StoredBatch {
  source: "csv" | "xlsx";
  category_key: string;
  product_status: "draft" | "active";
  rows_received: number;
  products_created: number;
  variants_created: number;
  products_rejected: number;
  rows_rejected: number;
  errors: ImportError[];
  errors_truncated: boolean;
}

export class BatchExistsError extends Error {
  constructor() {
    super("this import batch was already recorded");
    this.name = "BatchExistsError";
  }
}

export interface ImportBatchRepo {
  getBatch(
    q: Queryable,
    shopId: string,
    importId: string,
    batchNo: number,
  ): Promise<StoredBatch | null>;
  /** Written once, in the same transaction as the products it describes. Throws BatchExistsError on a duplicate. */
  insertBatch(
    q: Queryable,
    shopId: string,
    userId: string,
    importId: string,
    batchNo: number,
    fileName: string | null,
    b: StoredBatch,
  ): Promise<void>;
}

export const pgImportBatchRepo: ImportBatchRepo = {
  async getBatch(q, shopId, importId, batchNo) {
    const { rows } = await q.query<Record<string, unknown>>(
      `select source, category_key, product_status, rows_received, products_created, variants_created, products_rejected, rows_rejected, errors, errors_truncated
         from public.catalog_import_batches where shop_id = $1 and import_id = $2 and batch_no = $3`,
      [shopId, importId, batchNo],
    );
    const r = rows[0];
    if (!r) return null;
    return {
      source: r["source"] as StoredBatch["source"],
      category_key: String(r["category_key"]),
      product_status: r["product_status"] as StoredBatch["product_status"],
      rows_received: Number(r["rows_received"]),
      products_created: Number(r["products_created"]),
      variants_created: Number(r["variants_created"]),
      products_rejected: Number(r["products_rejected"]),
      rows_rejected: Number(r["rows_rejected"]),
      errors: (r["errors"] as ImportError[]) ?? [],
      errors_truncated: Boolean(r["errors_truncated"]),
    };
  },

  async insertBatch(q, shopId, userId, importId, batchNo, fileName, b) {
    try {
      await q.query(
        `insert into public.catalog_import_batches
           (shop_id, import_id, batch_no, source, file_name, category_key, product_status, rows_received, products_created, variants_created,
            products_rejected, rows_rejected, errors, errors_truncated, created_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb, $14, $15)`,
        [
          shopId,
          importId,
          batchNo,
          b.source,
          fileName,
          b.category_key,
          b.product_status,
          b.rows_received,
          b.products_created,
          b.variants_created,
          b.products_rejected,
          b.rows_rejected,
          JSON.stringify(b.errors),
          b.errors_truncated,
          userId,
        ],
      );
    } catch (err) {
      if (typeof err === "object" && err !== null && (err as { code?: string }).code === "23505")
        throw new BatchExistsError();
      throw err;
    }
  },
};

// ---------------------------------------------------------------- service

export interface CatalogImportService {
  /** Checks (dry_run) or imports ONE batch of rows. Same import_id and batch_no again: the stored answer, nothing created. */
  run(
    userId: string,
    shop: CatalogShop,
    body: ImportProductsRequest,
    requestId?: string,
  ): Promise<ImportResult>;
}

export const unavailableCatalogImportService: CatalogImportService = new Proxy(
  {} as CatalogImportService,
  {
    get: () => () =>
      Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured")),
  },
);

function capErrors(errors: ImportError[]): { kept: ImportError[]; truncated: boolean } {
  return {
    kept: errors.slice(0, IMPORT_LIMITS.maxErrorsKept),
    truncated: errors.length > IMPORT_LIMITS.maxErrorsKept,
  };
}

export function createCatalogImportService(deps: {
  tx: TxRunner;
  repo: CatalogRepo;
  registry: CatalogRegistryRepo;
  batches: ImportBatchRepo;
}): CatalogImportService {
  const { tx, repo, registry, batches } = deps;

  return {
    async run(userId, shop, body, requestId) {
      const status = body.status ?? "active";
      const categoryKey = body.category_key ?? "general";
      try {
        return await tx.inShopTx(userId, shop.id, async (q): Promise<ImportResult> => {
          // 1. A batch that was already imported answers from its record and creates nothing.
          if (!body.dry_run) {
            const old = await batches.getBatch(q, shop.id, body.import_id, body.batch_no);
            if (old) {
              return {
                import_id: body.import_id,
                batch_no: body.batch_no,
                dry_run: false,
                replayed: true,
                totals: {
                  rows_received: old.rows_received,
                  products_accepted: old.products_created,
                  variants_accepted: old.variants_created,
                  products_rejected: old.products_rejected,
                  rows_rejected: old.rows_rejected,
                },
                errors: old.errors,
                errors_truncated: old.errors_truncated,
                products: [],
              };
            }
          }

          // 2. Check every product of the batch.
          const category = await registry.getCategory(q, categoryKey);
          if (!category || category.status !== "active")
            fail([{ path: "category_key", message: "Unknown category" }]);
          const [defs, unitList] = await Promise.all([
            registry.attributeDefs(q, categoryKey),
            registry.listUnits(q),
          ]);
          const plan = planImport({
            rows: body.rows,
            defs,
            category: {
              default_unit: (category as NonNullable<typeof category>).default_unit,
              default_tracking: (category as NonNullable<typeof category>).default_tracking,
            },
            units: new Map(unitList.map((u) => [u.code, u])),
            currency: shop.currency,
            strict: status === "active",
          });
          const errors = [...plan.errors];
          const rejected = [...plan.rejected];
          let accepted = plan.accepted;

          // 3. SKUs that already exist in the shop reject their product.
          const wanted = accepted.flatMap((p) =>
            p.variants.flatMap((v) => (v.sku === null ? [] : [v.sku.toLowerCase()])),
          );
          const existing = await repo.findExistingSkus(q, shop.id, [...new Set(wanted)]);
          if (existing.size > 0) {
            const keep: typeof accepted = [];
            for (const p of accepted) {
              const clashes = p.variants.filter(
                (v) => v.sku !== null && existing.has(v.sku.toLowerCase()),
              );
              if (clashes.length === 0) keep.push(p);
              else {
                rejected.push({ name: p.name, rows: p.rows });
                for (const v of clashes)
                  errors.push({
                    row: v.row,
                    column: "sku",
                    code: "sku_exists",
                    message: "This SKU is already used in your shop",
                  });
              }
            }
            accepted = keep;
          }

          // 4. The shop's product limit. The first products of the batch fit, the rest are rejected, not silently dropped.
          const room = Math.max(
            0,
            PRODUCT_LIMITS.maxProducts - (await repo.countOpenProducts(q, shop.id)),
          );
          if (accepted.length > room) {
            for (const p of accepted.slice(room)) {
              rejected.push({ name: p.name, rows: p.rows });
              errors.push({
                row: p.rows[0] as number,
                code: "product_limit",
                message: "This shop reached its product limit",
              });
            }
            accepted = accepted.slice(0, room);
          }
          errors.sort((a, b) => a.row - b.row);
          const { kept, truncated } = capErrors(errors);
          const rowsRejected = rejected.reduce((n, g) => n + g.rows.length, 0);
          const variantsAccepted = accepted.reduce((n, p) => n + p.variants.length, 0);
          const totals = {
            rows_received: body.rows.length,
            products_accepted: accepted.length,
            variants_accepted: variantsAccepted,
            products_rejected: rejected.length,
            rows_rejected: rowsRejected,
          };
          const listed = (
            outcome: ImportProductOutcome["outcome"],
            ids: Map<string, string>,
          ): ImportProductOutcome[] =>
            [
              ...accepted.map((p) => ({
                name: p.name,
                rows: p.rows,
                outcome,
                ...(ids.has(p.name) ? { product_id: ids.get(p.name) as string } : {}),
              })),
              ...rejected.map((g) => ({
                name: g.name,
                rows: g.rows,
                outcome: "rejected" as const,
              })),
            ].slice(0, IMPORT_LIMITS.maxProductsListed);

          // 5. A check only: nothing is written.
          if (body.dry_run) {
            return {
              import_id: body.import_id,
              batch_no: body.batch_no,
              dry_run: true,
              replayed: false,
              totals,
              errors: kept,
              errors_truncated: truncated,
              products: listed("would_create", new Map()),
            };
          }

          // 6. Create the accepted products and the batch record in this ONE transaction. If anything fails, nothing stays.
          const ids = new Map<string, string>();
          for (const p of accepted) {
            const product = await repo.insertProduct(q, shop.id, userId, {
              name: p.name,
              description: p.description,
              categoryKey,
              attributes: p.attributes,
              status,
            });
            ids.set(p.name, product.id);
            for (const [i, v] of p.variants.entries()) {
              const { row: _row, ...input } = v;
              await repo.insertVariant(q, shop.id, userId, product.id, { ...input, position: i });
            }
          }
          await batches.insertBatch(
            q,
            shop.id,
            userId,
            body.import_id,
            body.batch_no,
            body.file_name ?? null,
            {
              source: body.source,
              category_key: categoryKey,
              product_status: status,
              rows_received: totals.rows_received,
              products_created: totals.products_accepted,
              variants_created: totals.variants_accepted,
              products_rejected: totals.products_rejected,
              rows_rejected: totals.rows_rejected,
              errors: kept,
              errors_truncated: truncated,
            },
          );
          await writeAudit(q, {
            shopId: shop.id,
            actor: { type: "user", id: userId },
            action: "product.import",
            entityType: "product_import",
            entityId: body.import_id,
            after: {
              batch_no: body.batch_no,
              source: body.source,
              category_key: categoryKey,
              status,
              ...totals,
            },
            ...(requestId ? { requestId } : {}),
          });
          return {
            import_id: body.import_id,
            batch_no: body.batch_no,
            dry_run: false,
            replayed: false,
            totals,
            errors: kept,
            errors_truncated: truncated,
            products: listed("created", ids),
          };
        });
      } catch (err) {
        if (err instanceof BatchExistsError)
          throw new HttpError(
            409,
            "import_batch_in_progress",
            "This batch is being imported already, try again in a moment",
          );
        if (err instanceof SkuTakenError)
          throw new HttpError(
            409,
            "sku_taken",
            "A SKU was taken while importing, check the file again",
          );
        throw err;
      }
    },
  };
}
