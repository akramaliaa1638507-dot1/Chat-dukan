import {
  accountDeletionCancelledSchema,
  accountDeletionCurrentSchema,
  accountDeletionRequestedSchema,
  accountDeletionShopsSchema,
} from "../account-deletion.js";
import type { AccountDeletionRequest } from "../account-deletion.js";
import type { ApiClient } from "./client.js";
import type { z } from "zod";

const base = "/v1/me/delete";

/** Account deletion of the signed-in person (phase 160 routes, screens of phase 164). Starting needs a session that used the second factor. */
export type AccountDeletionCurrent = z.infer<typeof accountDeletionCurrentSchema>;
export type AccountDeletionShops = z.infer<typeof accountDeletionShopsSchema>;
export type AccountDeletionRequested = z.infer<typeof accountDeletionRequestedSchema>;

export function getAccountDeletion(client: ApiClient): Promise<AccountDeletionCurrent> {
  return client.get(base, accountDeletionCurrentSchema);
}
export function listAccountDeletionShops(client: ApiClient): Promise<AccountDeletionShops> {
  return client.get(`${base}/shops`, accountDeletionShopsSchema);
}
export function requestAccountDeletion(
  client: ApiClient,
  body: AccountDeletionRequest,
): Promise<AccountDeletionRequested> {
  return client.post(base, body, accountDeletionRequestedSchema);
}
export function cancelAccountDeletion(client: ApiClient): Promise<{ cancelled: true }> {
  return client.post(`${base}/cancel`, {}, accountDeletionCancelledSchema);
}
