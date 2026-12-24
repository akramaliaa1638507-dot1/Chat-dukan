import { DEFAULT_RETENTION } from "@chatdukan/shared";
import type {
  ConsentEntry,
  ConsentPage,
  DataRequest,
  DataRequestPage,
  DeleteResponse,
  ExportResponse,
  PrivacySettingsResponse,
  RecordConsentRequest,
  RetentionSettings,
} from "@chatdukan/shared";
import { writeAudit } from "../../audit/audit-log.js";
import type { Queryable, TxRunner } from "../../db/pool.js";
import { HttpError } from "../../problem.js";
import type { CustomerDirectory } from "./directory.js";
import type { PrivacyHandlerRegistry } from "./handlers.js";
import { RequestInProgressError } from "./repo.js";
import type { PrivacyRepo } from "./repo.js";

export const MAX_EXPORT_BYTES = 5_000_000;

export interface PrivacyService {
  getSettings(userId: string, shopId: string): Promise<PrivacySettingsResponse>;
  updateSettings(
    userId: string,
    shopId: string,
    body: RetentionSettings,
    requestId?: string,
  ): Promise<PrivacySettingsResponse>;
  recordConsent(
    userId: string,
    shopId: string,
    body: RecordConsentRequest,
    requestId?: string,
  ): Promise<ConsentEntry>;
  listConsents(
    userId: string,
    shopId: string,
    o: { customerId: string | null; limit: number; before: string | null },
  ): Promise<ConsentPage>;
  exportCustomer(
    userId: string,
    shopId: string,
    customerId: string,
    requestId?: string,
  ): Promise<ExportResponse>;
  deleteCustomer(
    userId: string,
    shopId: string,
    customerId: string,
    requestId?: string,
  ): Promise<DeleteResponse>;
  listRequests(
    userId: string,
    shopId: string,
    o: { limit: number; before: string | null },
  ): Promise<DataRequestPage>;
  getRequest(userId: string, shopId: string, id: string): Promise<DataRequest | null>;
}

export const unavailablePrivacyService: PrivacyService = new Proxy({} as PrivacyService, {
  get: () => () =>
    Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured")),
});

/** Thrown inside the transaction once the request row exists, so the outside can record the failure. */
class ProcessingFailure extends Error {
  constructor(
    readonly failureCode: string,
    readonly http: HttpError,
  ) {
    super(failureCode);
  }
}

function counts(value: unknown, handlerId: string): Record<string, number> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new Error(`handler ${handlerId} returned a bad result`);
  for (const v of Object.values(value))
    if (typeof v !== "number" || !Number.isInteger(v) || v < 0)
      throw new Error(`handler ${handlerId} returned a bad count`);
  return value as Record<string, number>;
}

export interface PrivacyDeps {
  tx: TxRunner;
  repo: PrivacyRepo;
  handlers: PrivacyHandlerRegistry;
  customers: CustomerDirectory;
  now?: () => Date;
}

/**
 * Business rules of docs/03 section 8. The caller (the route) has already checked privacy.manage; every function runs in
 * ONE shop transaction, so an erasure either happens completely or not at all. Every change writes an audit row in that
 * same transaction. Exports are generated and returned once; they are not stored (no personal content in any table of this phase).
 */
export function createPrivacyService(deps: PrivacyDeps): PrivacyService {
  const { tx, repo, handlers, customers } = deps;
  const now = deps.now ?? (() => new Date());

  const toResponse = (s: RetentionSettings | null): PrivacySettingsResponse =>
    s ? { ...s, customized: true } : { ...DEFAULT_RETENTION, customized: false };

  /** Shared by export and delete: create the request, run `work`, complete it. Failures are recorded afterwards. */
  async function runRequest<T>(
    userId: string,
    shopId: string,
    type: DataRequest["type"],
    customerId: string,
    requestId: string | undefined,
    work: (q: Queryable) => Promise<{ result: Record<string, unknown>; payload: T }>,
  ): Promise<{ request: DataRequest; payload: T }> {
    try {
      return await tx.inShopTx(userId, shopId, async (q) => {
        if (!(await customers.exists(q, shopId, customerId)))
          throw new HttpError(404, "customer_not_found", "Customer not found");
        let created: DataRequest;
        try {
          created = await repo.insertRequest(q, { shopId, type, customerId, requestedBy: userId });
        } catch (err) {
          if (err instanceof RequestInProgressError)
            throw new HttpError(
              409,
              "request_in_progress",
              "A request for this customer is already running",
            );
          throw err;
        }
        await repo.setRequestStatus(q, shopId, created.id, "processing");
        let done: { result: Record<string, unknown>; payload: T };
        try {
          done = await work(q);
        } catch (err) {
          if (err instanceof ProcessingFailure) throw err;
          const code =
            err instanceof Error && "code" in err && typeof err.code === "string"
              ? err.code
              : "error";
          throw new ProcessingFailure(
            `failed:${code}`.slice(0, 80),
            new HttpError(500, "request_failed", "The request failed"),
          );
        }
        const request = await repo.setRequestStatus(q, shopId, created.id, "completed", {
          result: done.result,
        });
        await writeAudit(q, {
          shopId,
          actor: { type: "user", id: userId },
          action:
            type === "export" ? "privacy.export.complete" : "privacy.delete_customer.complete",
          entityType: "data_request",
          entityId: request.id,
          after: { type, status: "completed", result: done.result },
          ...(requestId ? { requestId } : {}),
        });
        return { request, payload: done.payload };
      });
    } catch (err) {
      if (!(err instanceof ProcessingFailure)) throw err;
      // Everything above was rolled back, request row included. Record the failure in its own transaction.
      try {
        await tx.inShopTx(userId, shopId, async (q) => {
          const created = await repo.insertRequest(q, {
            shopId,
            type,
            customerId,
            requestedBy: userId,
          });
          await repo.setRequestStatus(q, shopId, created.id, "processing");
          const failed = await repo.setRequestStatus(q, shopId, created.id, "failed", {
            failureCode: err.failureCode,
          });
          await writeAudit(q, {
            shopId,
            actor: { type: "user", id: userId },
            action: "privacy.request.failed",
            entityType: "data_request",
            entityId: failed.id,
            after: { type, status: "failed", failure_code: err.failureCode },
            ...(requestId ? { requestId } : {}),
          });
        });
      } catch {
        // Could not even record it: the caller still gets the failure answer below.
      }
      throw err.http;
    }
  }

  return {
    async getSettings(userId, shopId) {
      return toResponse(await tx.inShopTx(userId, shopId, (q) => repo.getSettings(q, shopId)));
    },

    async updateSettings(userId, shopId, body, requestId) {
      return tx.inShopTx(userId, shopId, async (q) => {
        const before = await repo.getSettings(q, shopId);
        await repo.upsertSettings(q, shopId, userId, body);
        await writeAudit(q, {
          shopId,
          actor: { type: "user", id: userId },
          action: "privacy.settings.update",
          entityType: "shop_privacy_settings",
          entityId: shopId,
          before: before ?? DEFAULT_RETENTION,
          after: body,
          ...(requestId ? { requestId } : {}),
        });
        return toResponse(body);
      });
    },

    async recordConsent(userId, shopId, body, requestId) {
      return tx.inShopTx(userId, shopId, async (q) => {
        if (!(await customers.exists(q, shopId, body.customer_id)))
          throw new HttpError(404, "customer_not_found", "Customer not found");
        const entry = await repo.insertConsent(q, {
          shopId,
          customerId: body.customer_id,
          purpose: body.purpose,
          granted: body.granted,
          channel: body.channel ?? null,
          textVersion: body.text_version,
          recordedBy: userId,
        });
        await writeAudit(q, {
          shopId,
          actor: { type: "user", id: userId },
          action: "privacy.consent.record",
          entityType: "consent_record",
          entityId: entry.id,
          after: {
            purpose: body.purpose,
            granted: body.granted,
            channel: body.channel ?? null,
            text_version: body.text_version,
          },
          ...(requestId ? { requestId } : {}),
        });
        return entry;
      });
    },

    async listConsents(userId, shopId, o) {
      const rows = await tx.inShopTx(userId, shopId, (q) =>
        repo.listConsents(q, shopId, { ...o, limit: o.limit + 1 }),
      );
      const entries = rows.slice(0, o.limit);
      const last = entries[entries.length - 1];
      return { entries, next_before: rows.length > o.limit && last ? last.id : null };
    },

    async exportCustomer(userId, shopId, customerId, requestId) {
      const generatedAt = now();
      const { request, payload } = await runRequest(
        userId,
        shopId,
        "export",
        customerId,
        requestId,
        async (q) => {
          const parts: Record<string, unknown> = {};
          const result: Record<string, unknown> = {};
          for (const h of handlers.list()) {
            try {
              parts[h.id] = await h.export(q, { shopId, customerId, now: generatedAt });
            } catch (err) {
              const code =
                err instanceof Error && "code" in err && typeof err.code === "string"
                  ? err.code
                  : "error";
              throw new ProcessingFailure(
                `handler_failed:${h.id}:${code}`.slice(0, 80),
                new HttpError(500, "request_failed", "The request failed"),
              );
            }
            result[h.id] = {
              bytes: Buffer.byteLength(JSON.stringify(parts[h.id]) ?? "null", "utf8"),
            };
          }
          if (Buffer.byteLength(JSON.stringify(parts), "utf8") > MAX_EXPORT_BYTES) {
            throw new ProcessingFailure(
              "export_too_large",
              new HttpError(
                413,
                "export_too_large",
                "The export is too large to send in one piece",
              ),
            );
          }
          return { result, payload: parts };
        },
      );
      return {
        request,
        export: {
          generated_at: generatedAt.toISOString(),
          customer_id: customerId,
          parts: payload,
        },
      };
    },

    async deleteCustomer(userId, shopId, customerId, requestId) {
      const { request } = await runRequest(
        userId,
        shopId,
        "delete_customer",
        customerId,
        requestId,
        async (q) => {
          const result: Record<string, unknown> = {};
          for (const h of handlers.list()) {
            if (!h.erase) continue;
            try {
              result[h.id] = counts(await h.erase(q, { shopId, customerId, now: now() }), h.id);
            } catch (err) {
              const code =
                err instanceof Error && "code" in err && typeof err.code === "string"
                  ? err.code
                  : "error";
              throw new ProcessingFailure(
                `handler_failed:${h.id}:${code}`.slice(0, 80),
                new HttpError(500, "request_failed", "The request failed"),
              );
            }
          }
          return { result, payload: null };
        },
      );
      return { request };
    },

    async listRequests(userId, shopId, o) {
      const rows = await tx.inShopTx(userId, shopId, (q) =>
        repo.listRequests(q, shopId, { ...o, limit: o.limit + 1 }),
      );
      const requests = rows.slice(0, o.limit);
      const last = requests[requests.length - 1];
      return { requests, next_before: rows.length > o.limit && last ? last.requested_at : null };
    },

    getRequest: (userId, shopId, id) =>
      tx.inShopTx(userId, shopId, (q) => repo.getRequest(q, shopId, id)),
  };
}
