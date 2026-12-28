import { adminSmsListSchema, smsSettingsStateSchema, type AdminSmsApprovalRequest, type AdminSmsList, type SmsSettingsRequest, type SmsSettingsState } from "../sms.js";
import type { ApiClient } from "./client.js";

const base = (shopId: string) => `/v1/shops/${encodeURIComponent(shopId)}/sms`;

export function getSmsSettings(client: ApiClient, shopId: string): Promise<SmsSettingsState> {
  return client.get(base(shopId), smsSettingsStateSchema);
}
export function saveSmsSettings(client: ApiClient, shopId: string, input: SmsSettingsRequest): Promise<SmsSettingsState> {
  return client.post(base(shopId), input, smsSettingsStateSchema);
}
export function getAdminSms(client: ApiClient): Promise<AdminSmsList> {
  return client.get("/v1/admin/sms", adminSmsListSchema);
}
export function setAdminSmsApproval(client: ApiClient, input: AdminSmsApprovalRequest): Promise<AdminSmsList> {
  return client.post("/v1/admin/sms", input, adminSmsListSchema);
}
