import { sendMessageResultSchema } from "../schemas/conversations.js";
import type { SendMessageResult } from "../schemas/conversations.js";
import { whatsAppTemplatesSchema } from "../schemas/whatsapp-templates.js";
import type {
  CreateWhatsAppTemplateRequest,
  SendWhatsAppTemplateRequest,
  WhatsAppTemplates,
} from "../schemas/whatsapp-templates.js";
import type { ApiClient } from "./client.js";

const base = (shopId: string) => `/v1/shops/${encodeURIComponent(shopId)}/whatsapp`;

/** Merchant: the shop's templates and their approval status. Needs integrations.manage. */
export function listWhatsAppTemplates(
  client: ApiClient,
  shopId: string,
): Promise<WhatsAppTemplates> {
  return client.get(`${base(shopId)}/templates`, whatsAppTemplatesSchema);
}

/** Merchant: send a new template to Meta for approval. Needs integrations.manage. */
export function createWhatsAppTemplate(
  client: ApiClient,
  shopId: string,
  body: CreateWhatsAppTemplateRequest,
): Promise<WhatsAppTemplates> {
  return client.post(`${base(shopId)}/templates`, body, whatsAppTemplatesSchema);
}

/** Merchant: ask Meta for the current status of every template. Needs integrations.manage. */
export function syncWhatsAppTemplates(
  client: ApiClient,
  shopId: string,
): Promise<WhatsAppTemplates> {
  return client.post(`${base(shopId)}/templates/sync`, {}, whatsAppTemplatesSchema);
}

/** Staff: send an approved template to the customer of a WhatsApp conversation (works outside the 24 hour window). Needs messages.send. */
export function sendWhatsAppTemplate(
  client: ApiClient,
  shopId: string,
  conversationId: string,
  body: SendWhatsAppTemplateRequest,
): Promise<SendMessageResult> {
  return client.post(
    `${base(shopId)}/conversations/${encodeURIComponent(conversationId)}/template`,
    body,
    sendMessageResultSchema,
  );
}

/** Staff: the APPROVED templates only, for the picker in the inbox (phase 22E). Needs messages.send, not integrations.manage. */
export function listApprovedWhatsAppTemplates(
  client: ApiClient,
  shopId: string,
): Promise<WhatsAppTemplates> {
  return client.get(`${base(shopId)}/templates/approved`, whatsAppTemplatesSchema);
}
