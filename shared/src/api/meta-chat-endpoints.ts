import { metaConnectionStateSchema, type ConnectMetaRequest, type DisconnectMetaRequest, type MetaConnectionState } from "../meta-chat.js";
import type { ApiClient } from "./client.js";

const base = (shopId: string) => `/v1/shops/${encodeURIComponent(shopId)}/meta-chat`;

export function getMetaConnection(client: ApiClient, shopId: string): Promise<MetaConnectionState> {
  return client.get(base(shopId), metaConnectionStateSchema);
}
export function connectMeta(client: ApiClient, shopId: string, body: ConnectMetaRequest): Promise<MetaConnectionState> {
  return client.post(`${base(shopId)}/connect`, body, metaConnectionStateSchema);
}
export function disconnectMeta(client: ApiClient, shopId: string, body: DisconnectMetaRequest): Promise<MetaConnectionState> {
  return client.post(`${base(shopId)}/disconnect`, body, metaConnectionStateSchema);
}
