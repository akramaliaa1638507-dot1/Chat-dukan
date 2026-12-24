import { GatewayRegistry } from "./registry.js";

/**
 * The gateways of this server, shared by the API (checkout links, webhook providers) and the worker (webhook jobs). EMPTY in phase 108: the first real
 * adapter registers itself here in its own phase, and nothing else changes (the webhook provider, the job handler and the credentials come with it).
 */
export const paymentGateways = new GatewayRegistry();
