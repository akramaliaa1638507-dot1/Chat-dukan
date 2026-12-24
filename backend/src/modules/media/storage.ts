/**
 * The private bucket of customer files, through Supabase Storage's REST API with the SERVICE-ROLE key (phase 22F-2). Only the API (for
 * short links) and the worker (for files) hold that key. It never reaches a browser, a log line, an error message or a database row.
 * Endpoints used (public guides, NOT yet checked against Supabase's own documentation, brief item 230):
 *   POST /storage/v1/bucket                      create the bucket (409 when it exists)
 *   POST /storage/v1/object/{bucket}/{path}      upload (x-upsert: true replaces)
 *   DELETE /storage/v1/object/{bucket}/{path}    delete (a missing file counts as deleted)
 *   POST /storage/v1/object/sign/{bucket}/{path} short-lived signed link, body { expiresIn }
 *   GET  /storage/v1/object/authenticated/{bucket}/{path}  read a file with the service key (phase 31B; same caveat)
 * Nothing here runs inside a database transaction (the callers make sure).
 */
export const MEDIA_BUCKET = "customer-media";

export class StorageError extends Error {
  override readonly name = "StorageError";
  constructor(
    /** "rejected": the storage said no (4xx). "unavailable": no answer, a server error, or an answer we cannot read. */
    readonly kind: "rejected" | "unavailable",
    readonly status: number | null,
  ) {
    super(`storage ${kind}${status === null ? "" : ` ${status}`}`);
  }
}

export interface MediaStorage {
  /** Creates the private bucket when it is missing. Safe to call again. */
  ensureBucket(): Promise<void>;
  upload(path: string, bytes: Uint8Array, mime: string): Promise<void>;
  /** A file that is already gone counts as deleted. */
  remove(path: string): Promise<void>;
  /** A link that works for `expiresInSeconds`. `downloadName` makes the browser save the file instead of showing it. */
  signedUrl(path: string, expiresInSeconds: number, downloadName?: string): Promise<string>;
}

/**
 * Reading a stored file (phase 31B: the transcription job). Kept apart from `MediaStorage` on purpose, so that code which only writes,
 * deletes or signs does not get a way to read customer files. A missing file is `rejected` (final), a failure to answer is `unavailable`.
 * A file larger than `maxBytes` is `rejected` too (it is never held in memory).
 */
export interface MediaReader {
  download(path: string, maxBytes: number): Promise<Uint8Array>;
}

export interface StorageOptions {
  /** The Supabase project URL (SUPABASE_URL). */
  url: string;
  /** The service-role key of the project (see config.ts). */
  serviceKey: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  uploadTimeoutMs?: number;
}

const rec = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

export function createMediaStorage(opts: StorageOptions): MediaStorage & MediaReader {
  const doFetch = opts.fetchImpl ?? fetch;
  const base = opts.url.replace(/\/+$/, "");
  const root = `${base}/storage/v1`;
  const timeoutMs = opts.timeoutMs ?? 15_000;
  const uploadTimeoutMs = opts.uploadTimeoutMs ?? 120_000;
  const auth: Record<string, string> = {
    Authorization: `Bearer ${opts.serviceKey}`,
    apikey: opts.serviceKey,
  };
  const encode = (path: string): string => path.split("/").map(encodeURIComponent).join("/");

  async function send(url: string, init: RequestInit, ms: number): Promise<Response> {
    try {
      return await doFetch(url, { ...init, signal: AbortSignal.timeout(ms), redirect: "error" });
    } catch {
      throw new StorageError("unavailable", null);
    }
  }
  // Too many requests (429) is "try later", like a server error; every other 4xx is a final no.
  const kindOf = (status: number): "rejected" | "unavailable" =>
    status >= 400 && status < 500 && status !== 429 ? "rejected" : "unavailable";

  /** Some Supabase versions put the real status in the body of a 400. */
  async function hasStatus(res: Response, want: number): Promise<boolean> {
    if (res.status === want) return true;
    if (res.status !== 400) return false;
    try {
      return String(rec(await res.json())?.["statusCode"]) === String(want);
    } catch {
      return false;
    }
  }

  return {
    async ensureBucket() {
      const res = await send(
        `${root}/bucket`,
        {
          method: "POST",
          headers: { ...auth, "Content-Type": "application/json" },
          body: JSON.stringify({ id: MEDIA_BUCKET, name: MEDIA_BUCKET, public: false }),
        },
        timeoutMs,
      );
      if (res.ok || (await hasStatus(res, 409))) return;
      throw new StorageError(kindOf(res.status), res.status);
    },

    async upload(path, bytes, mime) {
      const res = await send(
        `${root}/object/${MEDIA_BUCKET}/${encode(path)}`,
        {
          method: "POST",
          headers: { ...auth, "Content-Type": mime, "x-upsert": "true" },
          body: bytes as unknown as RequestInit["body"],
        },
        uploadTimeoutMs,
      );
      if (!res.ok) throw new StorageError(kindOf(res.status), res.status);
    },

    async remove(path) {
      const res = await send(
        `${root}/object/${MEDIA_BUCKET}/${encode(path)}`,
        { method: "DELETE", headers: auth },
        timeoutMs,
      );
      if (res.ok || (await hasStatus(res, 404))) return;
      throw new StorageError(kindOf(res.status), res.status);
    },

    async download(path, maxBytes) {
      const res = await send(
        `${root}/object/authenticated/${MEDIA_BUCKET}/${encode(path)}`,
        { method: "GET", headers: auth },
        uploadTimeoutMs,
      );
      if (!res.ok) throw new StorageError(kindOf(res.status), res.status);
      const declared = Number(res.headers.get("content-length"));
      if (Number.isFinite(declared) && declared > maxBytes)
        throw new StorageError("rejected", res.status);
      let bytes: Uint8Array;
      try {
        bytes = new Uint8Array(await res.arrayBuffer());
      } catch {
        throw new StorageError("unavailable", res.status);
      }
      if (bytes.byteLength > maxBytes) throw new StorageError("rejected", res.status);
      return bytes;
    },

    async signedUrl(path, expiresInSeconds, downloadName) {
      const res = await send(
        `${root}/object/sign/${MEDIA_BUCKET}/${encode(path)}`,
        {
          method: "POST",
          headers: { ...auth, "Content-Type": "application/json" },
          body: JSON.stringify({ expiresIn: expiresInSeconds }),
        },
        timeoutMs,
      );
      if (!res.ok) throw new StorageError(kindOf(res.status), res.status);
      let body: unknown;
      try {
        body = await res.json();
      } catch {
        throw new StorageError("unavailable", res.status);
      }
      const raw = rec(body)?.["signedURL"];
      if (typeof raw !== "string" || raw.length === 0)
        throw new StorageError("unavailable", res.status);
      const rel = raw.startsWith("/storage/v1")
        ? raw
        : `/storage/v1${raw.startsWith("/") ? "" : "/"}${raw}`;
      const full = new URL(`${base}${rel}`);
      // The answer is data: a link to any other host is refused.
      if (full.origin !== new URL(base).origin) throw new StorageError("unavailable", res.status);
      if (downloadName) full.searchParams.set("download", downloadName);
      return full.toString();
    },
  };
}
