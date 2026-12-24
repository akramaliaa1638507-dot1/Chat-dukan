import { z } from "zod";
import { getCountry } from "../registry/index.js";
import { FEATURE_FLAGS, FLAG_KEYS, isFlagKey } from "./flags.js";

/**
 * Phase 148 (old name 54, part 3): the admin API of the feature flags (routes under /v1/admin/feature-flags; database functions of migration 60).
 * The person is the verified caller only: no user id comes from the URL, the query or the body (strict schemas refuse one). WHO may do what is decided by the database
 * (reading: support, engineer, super_admin; changing: engineer, super_admin). What a request may name is decided here: a flag that exists, a scope that flag allows, a
 * country of the registry, a shop id; and every change needs a written reason, which is kept in the change log.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const scopeEnum = z.enum(["global", "country", "shop"]);
const reason = z.string().trim().min(1).max(300);

const targetShape = {
  flag_key: z.string().max(80),
  scope: scopeEnum,
  scope_value: z.string().max(40).nullable(),
};
type Target = { flag_key: string; scope: z.infer<typeof scopeEnum>; scope_value: string | null };

function checkTarget(t: Target, ctx: z.RefinementCtx): void {
  if (!isFlagKey(t.flag_key)) {
    ctx.addIssue({ code: "custom", path: ["flag_key"], message: "unknown flag" });
    return;
  }
  if (!(FEATURE_FLAGS[t.flag_key].scopes as readonly string[]).includes(t.scope)) {
    ctx.addIssue({
      code: "custom",
      path: ["scope"],
      message: `this flag cannot be set for scope ${t.scope}`,
    });
  }
  if (t.scope === "global" && t.scope_value !== null)
    ctx.addIssue({
      code: "custom",
      path: ["scope_value"],
      message: "must be null for the global scope",
    });
  if (t.scope === "country" && (t.scope_value === null || !getCountry(t.scope_value)))
    ctx.addIssue({
      code: "custom",
      path: ["scope_value"],
      message: "must be a country code of the registry",
    });
  if (t.scope === "shop" && (t.scope_value === null || !UUID.test(t.scope_value)))
    ctx.addIssue({ code: "custom", path: ["scope_value"], message: "must be a shop id" });
}

export const setFlagRequestSchema = z
  .object({ ...targetShape, enabled: z.boolean(), reason })
  .strict()
  .superRefine(checkTarget);
export const clearFlagRequestSchema = z
  .object({ ...targetShape, reason })
  .strict()
  .superRefine(checkTarget);
export type SetFlagRequest = z.infer<typeof setFlagRequestSchema>;
export type ClearFlagRequest = z.infer<typeof clearFlagRequestSchema>;

export const flagChangesQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).optional(),
    before: z.string().datetime().optional(),
  })
  .strict();

export const adminFlagRowSchema = z.object({
  flag_key: z.string(),
  scope: scopeEnum,
  scope_value: z.string().nullable(),
  enabled: z.boolean(),
  note: z.string().nullable(),
  updated_at: z.string(),
  /** False for a row whose key is no longer in the code list (shown so staff can clear it). */
  known: z.boolean(),
});
export const adminFlagDefinitionSchema = z.object({
  flag_key: z.enum(FLAG_KEYS as [string, ...string[]]),
  scopes: z.array(scopeEnum),
  default: z.boolean(),
  description: z.string(),
});
export const adminFlagListSchema = z.object({
  flags: z.array(adminFlagRowSchema),
  definitions: z.array(adminFlagDefinitionSchema),
});
export const adminFlagChangeSchema = z.object({
  id: z.string().uuid(),
  flag_key: z.string(),
  scope: scopeEnum,
  scope_value: z.string().nullable(),
  old_enabled: z.boolean().nullable(),
  new_enabled: z.boolean().nullable(),
  reason: z.string(),
  changed_by: z.string().uuid().nullable(),
  changed_at: z.string(),
});
export const adminFlagChangeListSchema = z.object({ changes: z.array(adminFlagChangeSchema) });
export const adminFlagResultSchema = z.object({ changed: z.boolean() });
