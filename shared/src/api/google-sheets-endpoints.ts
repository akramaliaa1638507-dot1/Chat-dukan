import { googleSheetsConnectionStateSchema, googleSheetsStartResponseSchema } from "../google-sheets.js";
import type { GoogleSheetsCompleteRequest, GoogleSheetsConnectionState } from "../google-sheets.js";
import type { ApiClient } from "./client.js";

const base = (shopId: string) => `/v1/shops/${encodeURIComponent(shopId)}/google-sheets`;

/** Merchant: this shop's Google Sheet. Needs integrations.manage. No answer has a token. */
export function getGoogleSheetsConnection(client: ApiClient, shopId: string): Promise<GoogleSheetsConnectionState> {
  return client.get(base(shopId), googleSheetsConnectionStateSchema);
}
export function startGoogleSheetsConnection(client: ApiClient, shopId: string): Promise<{ authorize_url: string }> {
  return client.post(`${base(shopId)}/start`, {}, googleSheetsStartResponseSchema);
}
export function completeGoogleSheetsConnection(client: ApiClient, shopId: string, input: GoogleSheetsCompleteRequest): Promise<GoogleSheetsConnectionState> {
  return client.post(`${base(shopId)}/complete`, input, googleSheetsConnectionStateSchema);
}
export function disconnectGoogleSheets(client: ApiClient, shopId: string): Promise<GoogleSheetsConnectionState> {
  return client.post(`${base(shopId)}/disconnect`, {}, googleSheetsConnectionStateSchema);
}
