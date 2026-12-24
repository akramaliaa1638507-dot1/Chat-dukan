import { z } from "zod";
import {
  FEATURE_FLAGS,
  FLAG_KEYS,
  clearFlagRequestSchema,
  flagChangesQuerySchema,
  isFlagKey,
  setFlagRequestSchema,
  type ClearFlagRequest,
  type SetFlagRequest,
} from "@chatdukan/shared";
import type { TxRunner } from "../../db/pool.js";
import { HttpError } from "../../problem.js";
import { mapAdminDbError } from "../platform-admin/service.js";
import type { FeatureFlagsService } from "./service.js";

/**
 * Phase 148: the admin side of the feature flags (migration 60). The route only checks the request shape and takes the person from the verified token. The database decides WHO may do what
 * (an active admin with MFA; read: support, engineer, super_admin; change: engineer, super_admin). This service decides WHAT may be named (a flag of the code list, a scope it allows) and, after a change, tells the
 * flags service of this process to forget its kept rows so this process sees the change at once (other processes see it within the keep time of 30 seconds).
 */
export interface AdminFlagRow {
  flagKey: string;
  scope: "global" | "country" | "shop";
  scopeValue: string | null;
  enabled: boolean;
  note: string | null;
  updatedAt: string;
  known: boolean;
}
export interface AdminFlagDefinition {
  flagKey: string;
  scopes: string[];
  default: boolean;
  description: string;
}
export interface AdminFlagChange {
  id: string;
  flagKey: string;
  scope: "global" | "country" | "shop";
  scopeValue: string | null;
  oldEnabled: boolean | null;
  newEnabled: boolean | null;
  reason: string;
  changedBy: string | null;
  changedAt: string;
}

export interface FlagsAdminRepo {
  list(userId: string): Promise<Omit<AdminFlagRow, "known">[]>;
  changes(userId: string, q: { limit: number; before: string | null }): Promise<AdminFlagChange[]>;
  set(userId: string, r: SetFlagRequest): Promise<boolean>;
  clear(userId: string, r: ClearFlagRequest): Promise<boolean>;
}

const TS = (c: string): string => `to_char(${c} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;
const scope = z.enum(["global", "country", "shop"]);
const listRow = z.object({
  flag_key: z.string(),
  scope,
  scope_value: z.string().nullable(),
  enabled: z.boolean(),
  note: z.string().nullable(),
  updated_at: z.string(),
});
const changeRow = z.object({
  id: z.string().uuid(),
  flag_key: z.string(),
  scope,
  scope_value: z.string().nullable(),
  old_enabled: z.boolean().nullable(),
  new_enabled: z.boolean().nullable(),
  reason: z.string(),
  changed_by: z.string().uuid().nullable(),
  changed_at: z.string(),
});
const boolRow = z.object({ ok: z.boolean() });

export function createFlagsAdminRepo(tx: TxRunner): FlagsAdminRepo {
  return {
    async list(userId) {
      const { rows } = await tx.inUserTx(userId, (c) =>
        c.query(
          `select flag_key, scope, scope_value, enabled, note, ${TS("updated_at")} as updated_at from private.admin_list_feature_flags()`,
        ),
      );
      return rows
        .map((r) => listRow.parse(r))
        .map((r) => ({
          flagKey: r.flag_key,
          scope: r.scope,
          scopeValue: r.scope_value,
          enabled: r.enabled,
          note: r.note,
          updatedAt: r.updated_at,
        }));
    },
    async changes(userId, q) {
      const { rows } = await tx.inUserTx(userId, (c) =>
        c.query(
          `select id, flag_key, scope, scope_value, old_enabled, new_enabled, reason, changed_by, ${TS("changed_at")} as changed_at from private.admin_list_feature_flag_changes($1::integer, $2::timestamptz)`,
          [q.limit, q.before],
        ),
      );
      return rows
        .map((r) => changeRow.parse(r))
        .map((r) => ({
          id: r.id,
          flagKey: r.flag_key,
          scope: r.scope,
          scopeValue: r.scope_value,
          oldEnabled: r.old_enabled,
          newEnabled: r.new_enabled,
          reason: r.reason,
          changedBy: r.changed_by,
          changedAt: r.changed_at,
        }));
    },
    async set(userId, r) {
      const { rows } = await tx.inUserTx(userId, (c) =>
        c.query("select private.admin_set_feature_flag($1, $2, $3, $4::boolean, $5) as ok", [
          r.flag_key,
          r.scope,
          r.scope_value,
          r.enabled,
          r.reason,
        ]),
      );
      return boolRow.parse(rows[0]).ok;
    },
    async clear(userId, r) {
      const { rows } = await tx.inUserTx(userId, (c) =>
        c.query("select private.admin_clear_feature_flag($1, $2, $3, $4) as ok", [
          r.flag_key,
          r.scope,
          r.scope_value,
          r.reason,
        ]),
      );
      return boolRow.parse(rows[0]).ok;
    },
  };
}

export interface FlagsAdminService {
  list(userId: string): Promise<{ flags: AdminFlagRow[]; definitions: AdminFlagDefinition[] }>;
  changes(userId: string, query: unknown): Promise<AdminFlagChange[]>;
  set(userId: string, body: unknown): Promise<{ changed: boolean }>;
  clear(userId: string, body: unknown): Promise<{ changed: boolean }>;
}

const unavailable = <T extends object>(): T =>
  new Proxy({} as T, {
    get: () => () =>
      Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured")),
  });
export const unavailableFlagsAdminService: FlagsAdminService = unavailable<FlagsAdminService>();

const invalid = (issues: { path: PropertyKey[]; message: string }[]): HttpError =>
  new HttpError(
    422,
    "validation_error",
    "Validation failed",
    undefined,
    {},
    issues.map((i) => ({ path: i.path.map(String).join("."), message: i.message })),
  );

/** The database refusals of migration 60, plus a double write of the same new row (23505), become clear answers. */
function mapError(err: unknown): unknown {
  const code =
    typeof err === "object" && err !== null ? (err as { code?: unknown }).code : undefined;
  if (code === "23505")
    return new HttpError(409, "conflict", "The flag was changed at the same moment; read it again");
  return mapAdminDbError(err);
}
async function guarded<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    throw mapError(err);
  }
}

export function createFlagsAdminService(deps: {
  repo: FlagsAdminRepo;
  flags?: Pick<FeatureFlagsService, "refresh">;
}): FlagsAdminService {
  const { repo, flags } = deps;
  return {
    async list(userId) {
      const rows = await guarded(() => repo.list(userId));
      return {
        flags: rows.map((r) => ({
          ...r,
          known:
            isFlagKey(r.flagKey) &&
            (FEATURE_FLAGS[r.flagKey].scopes as readonly string[]).includes(r.scope),
        })),
        definitions: FLAG_KEYS.map((k) => ({
          flagKey: k,
          scopes: [...FEATURE_FLAGS[k].scopes],
          default: FEATURE_FLAGS[k].default,
          description: FEATURE_FLAGS[k].description,
        })),
      };
    },
    async changes(userId, query) {
      const p = flagChangesQuerySchema.safeParse(query);
      if (!p.success) throw invalid(p.error.issues);
      return guarded(() =>
        repo.changes(userId, { limit: p.data.limit ?? 50, before: p.data.before ?? null }),
      );
    },
    async set(userId, body) {
      const p = setFlagRequestSchema.safeParse(body);
      if (!p.success) throw invalid(p.error.issues);
      const changed = await guarded(() => repo.set(userId, p.data));
      flags?.refresh();
      return { changed };
    },
    async clear(userId, body) {
      const p = clearFlagRequestSchema.safeParse(body);
      if (!p.success) throw invalid(p.error.issues);
      const changed = await guarded(() => repo.clear(userId, p.data));
      flags?.refresh();
      return { changed };
    },
  };
}
