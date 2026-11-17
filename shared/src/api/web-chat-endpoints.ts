import { publicChatConfigSchema, publicChatMessagesSchema, publicChatSentSchema, publicChatSessionSchema, web_chatStateSchema } from "../schemas/web-chat.js";
import type { PublicChatConfig, PublicChatMessages, PublicChatSendRequest, PublicChatSent, PublicChatSession, SetWebChatRequest, WebChatState } from "../schemas/web-chat.js";
import type { ApiClient } from "./client.js";

const web_chatBase = (shopId: string) => `/v1/shops/${encodeURIComponent(shopId)}/web-chat`;

/** Merchant: is the website chat on? Needs integrations.manage. */
export function getWebChat(client: ApiClient, shopId: string): Promise<WebChatState> {
  return client.get(web_chatBase(shopId), web_chatStateSchema);
}

/** Merchant: turn the website chat on or off. Needs integrations.manage. */
export function setWebChat(client: ApiClient, shopId: string, body: SetWebChatRequest): Promise<WebChatState> {
  return client.put(web_chatBase(shopId), body, web_chatStateSchema);
}

// ---- public: used by the widget page inside the visitor's browser. No sign-in; the visitor token goes in the Authorization header
// (give `createApiClient` a `getAccessToken` that returns it).

const chatBase = (slug: string) => `/v1/public/chat/${encodeURIComponent(slug)}`;

export function getPublicChatConfig(client: ApiClient, slug: string): Promise<PublicChatConfig> {
  return client.get(`${chatBase(slug)}/config`, publicChatConfigSchema);
}

export function startPublicChatSession(client: ApiClient, slug: string): Promise<PublicChatSession> {
  return client.post(`${chatBase(slug)}/session`, {}, publicChatSessionSchema);
}

export function sendPublicChatMessage(client: ApiClient, slug: string, body: PublicChatSendRequest): Promise<PublicChatSent> {
  return client.post(`${chatBase(slug)}/messages`, body, publicChatSentSchema);
}

export function getPublicChatMessages(client: ApiClient, slug: string): Promise<PublicChatMessages> {
  return client.get(`${chatBase(slug)}/messages`, publicChatMessagesSchema);
}
