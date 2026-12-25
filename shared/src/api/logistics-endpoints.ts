import { z } from "zod";
import { deliveryExceptionsResponseSchema } from "../courier.js";
import type { ApiClient } from "./client.js";

const enc = encodeURIComponent;
const base = (shopId: string) => `/v1/shops/${enc(shopId)}/ai/logistics`;
const advicePath = (shopId: string, id: string) => `${base(shopId)}/exceptions/${enc(id)}/advice`;
const agent = z.object({ enabled: z.boolean() });
const advice = z.object({ advice: z.object({ action: z.string(), ask_for: z.array(z.string()), created_at: z.string() }).nullable(), run_ended: z.boolean() });
const asked = z.object({ status: z.enum(["asked", "already_advised"]) });

export const listDeliveryExceptions = (client: ApiClient, shopId: string) => client.get(`/v1/shops/${enc(shopId)}/courier/exceptions`, deliveryExceptionsResponseSchema);
export const getLogisticsAgent = (client: ApiClient, shopId: string) => client.get(`${base(shopId)}/agent`, agent);
export const setLogisticsAgent = (client: ApiClient, shopId: string, enabled: boolean) => client.put(`${base(shopId)}/agent`, { enabled }, agent);
export const getLogisticsAdvice = (client: ApiClient, shopId: string, id: string, requestKey: string | null) => client.get(`${advicePath(shopId, id)}${requestKey ? `?request_key=${enc(requestKey)}` : ""}`, advice);
export const askLogisticsAdvice = (client: ApiClient, shopId: string, id: string, requestKey: string) => client.post(advicePath(shopId, id), { request_key: requestKey }, asked);
