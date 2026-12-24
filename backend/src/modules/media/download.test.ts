import { describe, expect, it, vi } from "vitest";
import type { Queryable } from "../../db/pool.js";
import type { CredentialStore } from "../../secrets/credentials.js";
import { GraphError } from "../whatsapp-connection/graph.js";
import { createMediaDownloader } from "./download.js";
import { MediaAddressError, MediaTooLargeError } from "./graph-media.js";
import type { GraphMedia } from "./graph-media.js";
import { passTx } from "./media-test-support.js";
import { MediaAlreadyAttachedError } from "./repo.js";
import type { MediaRepo, NewMessageMedia } from "./repo.js";
import { StorageError } from "./storage.js";
import type { MediaStorage } from "./storage.js";

const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ACCOUNT = "a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1";
const MSG = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const REF = { kind: "image", mediaId: "123456" } as const;

function setup(
  opts: {
    message?: { media_id: string | null } | null;
    token?: string | null;
    info?: () => Promise<{
      url: string;
      mimeType: string;
      sha256: string | null;
      fileSize: number | null;
    }>;
    download?: () => Promise<Uint8Array>;
    upload?: () => Promise<void>;
    attach?: () => Promise<string>;
  } = {},
) {
  const attached: NewMessageMedia[] = [];
  const uploads: { path: string; mime: string; size: number }[] = [];
  const repo = {
    findInbound: () =>
      Promise.resolve(opts.message === undefined ? { media_id: null } : opts.message),
    attach: (_q: Queryable, _s: string, _m: string, media: NewMessageMedia) => {
      attached.push(media);
      return opts.attach ? opts.attach() : Promise.resolve("media-1");
    },
  } as unknown as MediaRepo;
  const graph: GraphMedia = {
    info: vi.fn(
      opts.info ??
        (() =>
          Promise.resolve({
            url: "https://lookaside.fbsbx.com/x",
            mimeType: "image/jpeg",
            sha256: null,
            fileSize: 3,
          })),
    ),
    download: vi.fn(opts.download ?? (() => Promise.resolve(new Uint8Array([1, 2, 3])))),
  };
  const ensureBucket = vi.fn(() => Promise.resolve());
  const storage: MediaStorage = {
    ensureBucket,
    upload: (path, bytes, mime) => {
      uploads.push({ path, mime, size: bytes.byteLength });
      return opts.upload ? opts.upload() : Promise.resolve();
    },
    remove: () => Promise.resolve(),
    signedUrl: () => Promise.resolve("x"),
  };
  const credentials = {
    get: vi.fn(() => Promise.resolve(opts.token === undefined ? "token" : opts.token)),
  } as unknown as CredentialStore;
  return {
    run: () =>
      createMediaDownloader({ tx: passTx, repo, graph, storage, credentials }).fetchAndStore(
        SHOP,
        ACCOUNT,
        MSG,
        REF,
      ),
    attached,
    uploads,
    graph,
    ensureBucket,
    credentials,
  };
}

describe("media downloader", () => {
  it("stores the file under shop/message and writes the row once", async () => {
    const t = setup();
    expect(await t.run()).toEqual({ status: "stored" });
    expect(t.uploads).toEqual([{ path: `${SHOP}/${MSG}`, mime: "image/jpeg", size: 3 }]);
    expect(t.attached).toHaveLength(1);
    expect(t.attached[0]).toMatchObject({
      kind: "image",
      mime: "image/jpeg",
      sizeBytes: 3,
      storagePath: `${SHOP}/${MSG}`,
    });
    expect(t.attached[0]?.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(t.credentials.get).toHaveBeenCalledWith(SHOP, ACCOUNT, { type: "system" });
  });

  it("does nothing for a message that already has its file (a repeated event)", async () => {
    const t = setup({ message: { media_id: "m" } });
    expect(await t.run()).toEqual({ status: "stored" });
    expect(t.graph.info).not.toHaveBeenCalled();
  });

  it("skips a message that does not exist, and a shop without a token", async () => {
    expect(await setup({ message: null }).run()).toEqual({
      status: "skipped",
      reason: "message_not_found",
    });
    expect(await setup({ token: null }).run()).toEqual({
      status: "skipped",
      reason: "no_credential",
    });
  });

  it("skips a type that is not on the list, before downloading", async () => {
    const t = setup({
      info: () =>
        Promise.resolve({
          url: "https://lookaside.fbsbx.com/x",
          mimeType: "image/svg+xml",
          sha256: null,
          fileSize: 3,
        }),
    });
    expect(await t.run()).toEqual({ status: "skipped", reason: "mime_not_allowed" });
    expect(t.graph.download).not.toHaveBeenCalled();
  });

  it("skips a file that is too large, by the size Meta states and by the download", async () => {
    const big = setup({
      info: () =>
        Promise.resolve({
          url: "https://lookaside.fbsbx.com/x",
          mimeType: "image/jpeg",
          sha256: null,
          fileSize: 50_000_000,
        }),
    });
    expect(await big.run()).toEqual({ status: "skipped", reason: "too_large" });
    expect(big.graph.download).not.toHaveBeenCalled();
    expect(
      await setup({ download: () => Promise.reject(new MediaTooLargeError("x")) }).run(),
    ).toEqual({ status: "skipped", reason: "too_large" });
  });

  it("skips when Meta says no or the address is not Meta's, retries when Meta cannot be reached", async () => {
    expect(
      await setup({ info: () => Promise.reject(new GraphError("rejected", 404)) }).run(),
    ).toEqual({ status: "skipped", reason: "rejected" });
    expect(
      await setup({ download: () => Promise.reject(new MediaAddressError("x")) }).run(),
    ).toEqual({ status: "skipped", reason: "bad_address" });
    expect(
      await setup({ info: () => Promise.reject(new GraphError("unavailable", 503)) }).run(),
    ).toEqual({ status: "retry" });
    expect(
      await setup({ download: () => Promise.reject(new GraphError("unavailable", null)) }).run(),
    ).toEqual({ status: "retry" });
  });

  it("skips an empty file", async () => {
    expect(await setup({ download: () => Promise.resolve(new Uint8Array(0)) }).run()).toEqual({
      status: "skipped",
      reason: "empty",
    });
  });

  it("makes the bucket and tries the upload once more; retries when the storage stays down", async () => {
    let n = 0;
    const t = setup({
      upload: () =>
        n++ === 0 ? Promise.reject(new StorageError("rejected", 404)) : Promise.resolve(),
    });
    expect(await t.run()).toEqual({ status: "stored" });
    expect(t.ensureBucket).toHaveBeenCalledTimes(1);
    expect(t.uploads).toHaveLength(2);
    const down = setup({ upload: () => Promise.reject(new StorageError("unavailable", 503)) });
    expect(await down.run()).toEqual({ status: "retry" });
    expect(down.attached).toHaveLength(0);
  });

  it("treats a message that got its file in the meantime as done", async () => {
    expect(
      await setup({ attach: () => Promise.reject(new MediaAlreadyAttachedError("x")) }).run(),
    ).toEqual({ status: "stored" });
  });

  it("lets an unknown error through (the event is tried again)", async () => {
    await expect(
      setup({ attach: () => Promise.reject(new Error("database down")) }).run(),
    ).rejects.toThrow("database down");
  });
});
