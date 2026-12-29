import { clientErrorAcceptedSchema, type ClientError } from "../client-errors.js";
import type { ApiClient } from "./client.js";

export function sendClientError(client: ApiClient, report: ClientError) {
  return client.post("/v1/client-errors/report", report, clientErrorAcceptedSchema);
}
