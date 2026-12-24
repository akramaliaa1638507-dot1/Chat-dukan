import { GraphError } from "../whatsapp-connection/graph.js";

/**
 * The two Graph calls that fetch a customer's file (phase 22F-2). Facts used (public guides, NOT yet checked against Meta's own
 * documentation, brief item 230):
 *  - `GET /{media_id}` with the shop's token answers { url, mime_type, sha256, file_size }; the url works for a few minutes only;
 *  - `GET {url}` WITH the same bearer token returns the file.
 * The token is never logged and never put in an error. Every call has a time limit. The download is read as a stream and stops at the
 * size limit, so an oversized or endless answer cannot fill the memory of the worker. Nothing here runs inside a database transaction.
 */
export class MediaTooLargeError extends Error {
  override readonly name = "MediaTooLargeError";
}
/** The download address is not one of Meta's hosts (or not https). Final: the answer is not trusted. */
export class MediaAddressError extends Error {
  override readonly name = "MediaAddressError";
}

export interface MediaInfo {
  url: string;
  mimeType: string;
  sha256: string | null;
  fileSize: number | null;
}

export interface GraphMedia {
  info(token: string, mediaId: string): Promise<MediaInfo>;
  download(token: string, url: string, maxBytes: number): Promise<Uint8Array>;
}

export interface GraphMediaOptions {
  /** For example "v23.0": set in the environment on purpose (META_GRAPH_VERSION), never guessed here. */
  version: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  downloadTimeoutMs?: number;
}

/** Meta's file servers. Anything else is refused before a request is made (the token must not go to another host). */
const HOST_SUFFIXES = [
  ".fbsbx.com",
  ".facebook.com",
  ".fbcdn.net",
  ".whatsapp.net",
  ".whatsapp.com",
];

export function isMetaFileUrl(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.username || u.password || u.port) return false;
  return HOST_SUFFIXES.some((s) => u.hostname.endsWith(s));
}

const rec = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);
const MEDIA_ID = /^[0-9]{1,40}$/;

export function createGraphMedia(opts: GraphMediaOptions): GraphMedia {
  const doFetch = opts.fetchImpl ?? fetch;
  const base = `https://graph.facebook.com/${opts.version}`;
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const downloadTimeoutMs = opts.downloadTimeoutMs ?? 60_000;
  const kindOf = (status: number): "rejected" | "unavailable" =>
    status >= 400 && status < 500 && status !== 429 ? "rejected" : "unavailable";

  return {
    async info(token, mediaId) {
      if (!MEDIA_ID.test(mediaId)) throw new GraphError("rejected", null);
      let res: Response;
      try {
        res = await doFetch(`${base}/${mediaId}`, {
          method: "GET",
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(timeoutMs),
          redirect: "error",
        });
      } catch {
        throw new GraphError("unavailable", null);
      }
      if (!res.ok) throw new GraphError(kindOf(res.status), res.status);
      let body: unknown;
      try {
        body = await res.json();
      } catch {
        throw new GraphError("unavailable", res.status);
      }
      const r = rec(body);
      const url = str(r?.["url"]);
      const mimeType = str(r?.["mime_type"]);
      if (!url || !mimeType) throw new GraphError("rejected", res.status);
      const size =
        typeof r?.["file_size"] === "number" &&
        Number.isFinite(r["file_size"]) &&
        r["file_size"] >= 0
          ? r["file_size"]
          : null;
      const sha = str(r?.["sha256"]);
      return { url, mimeType, sha256: sha, fileSize: size };
    },

    async download(token, url, maxBytes) {
      if (!isMetaFileUrl(url)) throw new MediaAddressError("the file address is not a Meta host");
      let res: Response;
      try {
        res = await doFetch(url, {
          method: "GET",
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(downloadTimeoutMs),
          redirect: "error",
        });
      } catch {
        throw new GraphError("unavailable", null);
      }
      if (!res.ok) throw new GraphError(kindOf(res.status), res.status);
      const declared = Number(res.headers.get("content-length"));
      if (Number.isFinite(declared) && declared > maxBytes)
        throw new MediaTooLargeError("the file is larger than the limit");
      const reader = res.body?.getReader();
      if (!reader) throw new GraphError("unavailable", res.status);
      const chunks: Uint8Array[] = [];
      let total = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          total += value.byteLength;
          if (total > maxBytes) {
            await reader.cancel().catch(() => undefined);
            throw new MediaTooLargeError("the file is larger than the limit");
          }
          chunks.push(value);
        }
      } catch (err) {
        if (err instanceof MediaTooLargeError) throw err;
        throw new GraphError("unavailable", res.status);
      }
      return Buffer.concat(chunks);
    },
  };
}
