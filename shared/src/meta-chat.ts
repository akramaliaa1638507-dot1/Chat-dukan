import { z } from "zod";

/** Phase 223: connect a shop's Facebook Page (Messenger) or the Instagram account linked to it (docs/22). */
export const metaChannelSchema = z.enum(["messenger", "instagram"]);
export const connectMetaRequestSchema = z.object({ channel: metaChannelSchema, page_access_token: z.string().trim().min(20).max(1000) }).strict();
export type ConnectMetaRequest = z.infer<typeof connectMetaRequestSchema>;
export const disconnectMetaRequestSchema = z.object({ channel: metaChannelSchema }).strict();
export type DisconnectMetaRequest = z.infer<typeof disconnectMetaRequestSchema>;
export const metaConnectionStateSchema = z
  .object({ configured: z.boolean(), accounts: z.array(z.object({ channel: metaChannelSchema, status: z.enum(["pending", "connected", "error", "disabled", "revoked"]), name: z.string().nullable() }).strict()) })
  .strict();
export type MetaConnectionState = z.infer<typeof metaConnectionStateSchema>;
