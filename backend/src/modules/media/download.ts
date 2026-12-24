import { createHash } from "node:crypto";
import type { TxRunner } from "../../db/pool.js";
import type { CredentialStore } from "../../secrets/credentials.js";
import { GraphError } from "../whatsapp-connection/graph.js";
import { MediaAddressError, MediaTooLargeError } from "./graph-media.js";
import type { GraphMedia } from "./graph-media.js";
import { MediaAlreadyAttachedError } from "./repo.js";
import type { MediaRepo } from "./repo.js";
import { MEDIA_MAX_BYTES, isAllowedMime, mediaPath, normalizeMime } from "./rules.js";
import type { MediaKind } from "./rules.js";
import { StorageError } from "./storage.js";
import type { MediaStorage } from "./storage.js";

/** What the payload says about the file of one incoming message. */
export interface InboundMediaRef {
  kind: MediaKind;
  /** Meta's id of the file (not the file). */
  mediaId: string;
}

/**
 * stored: the file is in the bucket and the message points at it (also when an earlier try already did it).
 * skipped: final, nothing more to try (a type or size we do not store, no token, Meta said no). The message keeps its text marker.
 * retry: Meta or the storage could not be reached; the caller may try the whole event again.
 */
export type MediaOutcome =
  { status: "stored" } | { status: "skipped"; reason: string } | { status: "retry" };

export interface MediaIntake {
  fetchAndStore(
    shopId: string,
    accountId: string,
    messageId: string,
    ref: InboundMediaRef,
  ): Promise<MediaOutcome>;
}

/**
 * Fetches one customer file and stores it (phase 22F-2). It runs AFTER the message is stored (the message is never held back by a file) and
 * in this order, with no outside call inside a transaction:
 *  1. read (transaction): the message exists and has no file yet; a repeat of the event ends here with `stored`;
 *  2. the token comes from the credential store, then Meta: the file's address, then the file (size limit while reading);
 *  3. checks: the type is on the list of rules.ts and the size is within its limit; the file is hashed;
 *  4. upload to the private bucket under `shop_id/message_id` (the same path on a retry, so nothing is left over);
 *  5. write (transaction): the media row and the message's `media_id`, once.
 * A crash between 4 and 5 leaves one file that the retry replaces. Known gap (brief item 231): if every retry fails after 4, that file
 * stays without a row; nothing lists such files yet.
 */
export function createMediaDownloader(deps: {
  tx: TxRunner;
  repo: MediaRepo;
  graph: GraphMedia;
  storage: MediaStorage;
  credentials: CredentialStore;
}): MediaIntake {
  const { tx, repo, graph, storage, credentials } = deps;

  return {
    async fetchAndStore(shopId, accountId, messageId, ref) {
      const message = await tx.inJobTx(shopId, (q) => repo.findInbound(q, shopId, messageId));
      if (!message) return { status: "skipped", reason: "message_not_found" };
      if (message.media_id !== null) return { status: "stored" };

      const token = await credentials.get(shopId, accountId, { type: "system" });
      if (!token) return { status: "skipped", reason: "no_credential" };

      const cap = MEDIA_MAX_BYTES[ref.kind];
      let bytes: Uint8Array;
      let mime: string;
      try {
        const info = await graph.info(token, ref.mediaId);
        mime = normalizeMime(info.mimeType);
        if (!isAllowedMime(ref.kind, mime))
          return { status: "skipped", reason: "mime_not_allowed" };
        if (info.fileSize !== null && info.fileSize > cap)
          return { status: "skipped", reason: "too_large" };
        bytes = await graph.download(token, info.url, cap);
      } catch (err) {
        if (err instanceof MediaTooLargeError) return { status: "skipped", reason: "too_large" };
        if (err instanceof MediaAddressError) return { status: "skipped", reason: "bad_address" };
        if (err instanceof GraphError)
          return err.kind === "rejected"
            ? { status: "skipped", reason: "rejected" }
            : { status: "retry" };
        throw err;
      }
      if (bytes.byteLength === 0) return { status: "skipped", reason: "empty" };

      const storagePath = mediaPath(shopId, messageId);
      try {
        try {
          await storage.upload(storagePath, bytes, mime);
        } catch (err) {
          if (!(err instanceof StorageError)) throw err;
          // The bucket may not exist yet (the migration creates it only when the storage schema was there): make it, try once more.
          await storage.ensureBucket();
          await storage.upload(storagePath, bytes, mime);
        }
      } catch (err) {
        if (err instanceof StorageError) return { status: "retry" };
        throw err;
      }

      const sha256 = createHash("sha256").update(bytes).digest("hex");
      try {
        await tx.inJobTx(shopId, (q) =>
          repo.attach(q, shopId, messageId, {
            kind: ref.kind,
            mime,
            sizeBytes: bytes.byteLength,
            sha256,
            storagePath,
          }),
        );
      } catch (err) {
        if (err instanceof MediaAlreadyAttachedError) return { status: "stored" };
        throw err;
      }
      return { status: "stored" };
    },
  };
}
