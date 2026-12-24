import { Router } from "express";
import type { RequestHandler } from "express";
import {
  adminFlagChangeListSchema,
  adminFlagListSchema,
  adminFlagResultSchema,
} from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import type { FlagsAdminService } from "../modules/feature-flags/admin.js";

/**
 * Mounted at /v1/admin/feature-flags (phase 148). The admin API of the feature flags. No shop. The person is the verified caller only: no user id comes from the URL, the query or the body (strict
 * schemas refuse one). WHO may do what is decided by the database (an active admin with MFA; read: support, engineer, super_admin; change: engineer, super_admin), so every refusal is one 403.
 * Every change needs a written reason and is kept in the change log. Two POST routes (set, clear) instead of a DELETE with a body.
 */
export function adminFeatureFlagsRouter(
  service: FlagsAdminService,
  limits: { settings: RequestHandler },
): Router {
  const router = Router();

  router.get("/", limits.settings, async (req, res) => {
    const out = await service.list(getAuth(req).userId);
    res.json(
      adminFlagListSchema.parse({
        flags: out.flags.map((f) => ({
          flag_key: f.flagKey,
          scope: f.scope,
          scope_value: f.scopeValue,
          enabled: f.enabled,
          note: f.note,
          updated_at: f.updatedAt,
          known: f.known,
        })),
        definitions: out.definitions.map((d) => ({
          flag_key: d.flagKey,
          scopes: d.scopes,
          default: d.default,
          description: d.description,
        })),
      }),
    );
  });

  router.get("/changes", limits.settings, async (req, res) => {
    const rows = await service.changes(getAuth(req).userId, req.query);
    res.json(
      adminFlagChangeListSchema.parse({
        changes: rows.map((c) => ({
          id: c.id,
          flag_key: c.flagKey,
          scope: c.scope,
          scope_value: c.scopeValue,
          old_enabled: c.oldEnabled,
          new_enabled: c.newEnabled,
          reason: c.reason,
          changed_by: c.changedBy,
          changed_at: c.changedAt,
        })),
      }),
    );
  });

  router.post("/set", limits.settings, async (req, res) => {
    res.json(adminFlagResultSchema.parse(await service.set(getAuth(req).userId, req.body)));
  });

  router.post("/clear", limits.settings, async (req, res) => {
    res.json(adminFlagResultSchema.parse(await service.clear(getAuth(req).userId, req.body)));
  });

  return router;
}
