import { courierAcceptedSchema, courierJobsResponseSchema, courierSavedSchema, courierSettingsResponseSchema } from "../courier.js";
import type { UpdateCourierSettingsRequest } from "../courier.js";
import { deliveryPolicySchema } from "../schemas/logistics.js";
import type { ApiClient } from "./client.js";

const base = (shopId: string) => `/v1/shops/${encodeURIComponent(shopId)}/courier`;
const jobPath = (shopId: string, jobId: string) => `${base(shopId)}/jobs/${encodeURIComponent(jobId)}`;

export const listCourierJobs = (client: ApiClient, shopId: string) => client.get(`${base(shopId)}/jobs`, courierJobsResponseSchema);
export const dispatchCourier = (client: ApiClient, shopId: string, deliveryId: string) => client.post(`${base(shopId)}/jobs`, { delivery_id: deliveryId }, courierAcceptedSchema);
export const retryCourierJob = (client: ApiClient, shopId: string, jobId: string) => client.post(`${jobPath(shopId, jobId)}/retry`, {}, courierAcceptedSchema);
export const cancelCourierJob = (client: ApiClient, shopId: string, jobId: string, confirmed: boolean) => client.post(`${jobPath(shopId, jobId)}/cancel`, { confirmed_with_courier: confirmed }, courierAcceptedSchema);
export const recordCourierCash = (client: ApiClient, shopId: string, jobId: string, collectedMinor: number) => client.post(`${jobPath(shopId, jobId)}/cash`, { collected_minor: collectedMinor }, courierAcceptedSchema);
export const getCourierSettings = (client: ApiClient, shopId: string) => client.get(`${base(shopId)}/settings`, courierSettingsResponseSchema);
export const saveCourierSettings = (client: ApiClient, shopId: string, courierKey: string, body: UpdateCourierSettingsRequest) => client.put(`${base(shopId)}/settings/${encodeURIComponent(courierKey)}`, body, courierSavedSchema);
export const getCourierPolicy = (client: ApiClient, shopId: string) => client.get(`${base(shopId)}/policy`, deliveryPolicySchema);
export const saveBookingAttempts = (client: ApiClient, shopId: string, attempts: number) => client.put(`${base(shopId)}/policy`, { max_booking_attempts: attempts }, deliveryPolicySchema);
