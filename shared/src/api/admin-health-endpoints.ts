import { adminHealthSchema, type AdminHealth } from "../admin-health.js";
import type { ApiClient } from "./client.js";

export function getAdminHealth(client: ApiClient): Promise<AdminHealth> {
  return client.get("/v1/admin/health/checks", adminHealthSchema);
}
