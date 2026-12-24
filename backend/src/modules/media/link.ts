import { z } from "zod";
import type { TxRunner } from "../../db/pool.js";
import { HttpError } from "../../problem.js";
import type { MediaRepo } from "./repo.js";
import { SIGNED_LINK_SECONDS } from "./rules.js";
import { StorageError } from "./storage.js";
import type { MediaStorage } from "./storage.js";

export const mediaLinkSchema = z.object({
  url: z.string().url(),
  expires_in_seconds: z.number().int().positive(),
  kind: z.enum(["image", "audio", "video", "document", "sticker"]),
  mime: z.string().min(3).max(100),
  size_bytes: z.number().int().nonnegative(),
});
export type MediaLink = z.infer<typeof mediaLinkSchema>;

export interface MediaLinkService {
  link(
    userId: string,
    shopId: string,
    conversationId: string,
    messageId: string,
  ): Promise<MediaLink>;
}

/** Answers 503 until the storage key is set (see server.ts), like the other services without their configuration. */
export const unavailableMediaLinkService: MediaLinkService = {
  link: () =>
    Promise.reject(new HttpError(503, "media_unavailable", "File storage is not configured")),
};

const notFound = () => new HttpError(404, "media_not_found", "File not found");

/**
 * A short-lived link to ONE customer file (phase 22F-2). The row is read in a transaction of the signed-in member's shop, so a message
 * of another shop is simply not found. A file that is marked for deletion or already deleted gets no link. The bucket has no policy for
 * browsers: the link is the only way a browser reaches a file, and it dies after SIGNED_LINK_SECONDS.
 */
export function createMediaLinkService(deps: {
  tx: TxRunner;
  repo: MediaRepo;
  storage: MediaStorage;
}): MediaLinkService {
  const { tx, repo, storage } = deps;
  return {
    async link(userId, shopId, conversationId, messageId) {
      const row = await tx.inShopTx(userId, shopId, (q) =>
        repo.forLink(q, shopId, conversationId, messageId),
      );
      if (!row || row.file_state !== "stored") throw notFound();
      let url: string;
      try {
        // A document is saved, not shown: the browser never renders a file a customer sent.
        url = await storage.signedUrl(
          row.storage_path,
          SIGNED_LINK_SECONDS,
          row.kind === "document" ? "file" : undefined,
        );
      } catch (err) {
        if (err instanceof StorageError)
          throw new HttpError(503, "media_unavailable", "File storage could not be reached");
        throw err;
      }
      return mediaLinkSchema.parse({
        url,
        expires_in_seconds: SIGNED_LINK_SECONDS,
        kind: row.kind,
        mime: row.mime,
        size_bytes: Number(row.size_bytes),
      });
    },
  };
}
