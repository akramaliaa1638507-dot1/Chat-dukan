import { adminDeadJobListSchema, type AdminDeadJobList, type AdminRetryJobRequest } from "../admin-jobs.js";
import { adminBillingResultSchema } from "../billing.js";
import type { ApiClient } from "./client.js";

export function getAdminDeadJobs(client: ApiClient): Promise<AdminDeadJobList> {
  return client.get("/v1/admin/jobs/dead", adminDeadJobListSchema);
}
export function retryAdminDeadJob(client: ApiClient, body: AdminRetryJobRequest) {
  return client.post("/v1/admin/jobs/retry", body, adminBillingResultSchema);
}
