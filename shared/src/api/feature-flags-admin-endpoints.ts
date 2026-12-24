import { adminMeSchema } from "../admin-company-ai.js";
import {
  adminFlagChangeListSchema,
  adminFlagListSchema,
  adminFlagResultSchema,
  type ClearFlagRequest,
  type SetFlagRequest,
} from "../feature-flags/admin-api.js";
import type { ApiClient } from "./client.js";

const base = "/v1/admin/feature-flags";

/** Phase 149 (web screen of phase 148's routes). Who may do what is decided by the server (reading: support, engineer, super_admin; changing: engineer, super_admin). */
export const getAdminRole = (client: ApiClient) =>
  client.get("/v1/admin/company-ai/me", adminMeSchema);
export const listAdminFlags = (client: ApiClient) => client.get(base, adminFlagListSchema);
export const listAdminFlagChanges = (client: ApiClient, limit: number) =>
  client.get(
    `${base}/changes?limit=${encodeURIComponent(String(limit))}`,
    adminFlagChangeListSchema,
  );
export const setAdminFlag = (client: ApiClient, body: SetFlagRequest) =>
  client.post(`${base}/set`, body, adminFlagResultSchema);
export const clearAdminFlag = (client: ApiClient, body: ClearFlagRequest) =>
  client.post(`${base}/clear`, body, adminFlagResultSchema);
