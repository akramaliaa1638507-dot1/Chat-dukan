import { describe, expect, it, vi } from "vitest";
import type { Queryable } from "../../db/pool.js";
import { createMediaLinkService } from "./link.js";
import { passTx } from "./media-test-support.js";
import type { LinkRow, MediaRepo } from "./repo.js";
import { StorageError } from "./storage.js";
import type { MediaStorage } from "./storage.js";

const USER = "11111111-1111-4111-8111-111111111111";
const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CONV = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const MSG = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function setup(
  row: LinkRow | null,
  sign: () => Promise<string> = () =>
    Promise.resolve("https://abc.supabase.co/storage/v1/object/sign/customer-media/x?token=T"),
) {
  const signedUrl = vi.fn(sign);
  const repo = {
    forLink: (_q: Queryable, _s: string, _c: string, _m: string) => Promise.resolve(row),
  } as unknown as MediaRepo;
  const storage = { signedUrl } as unknown as MediaStorage;
  return { service: createMediaLinkService({ tx: passTx, repo, storage }), signedUrl };
}
const stored = (over: Partial<LinkRow> = {}): LinkRow => ({
  kind: "image",
  mime: "image/jpeg",
  size_bytes: "1234",
  storage_path: `${SHOP}/${MSG}`,
  file_state: "stored",
  ...over,
});

describe("media link", () => {
  it("makes a short link for a stored file", async () => {
    const t = setup(stored());
    const r = await t.service.link(USER, SHOP, CONV, MSG);
    expect(r).toMatchObject({
      expires_in_seconds: 300,
      kind: "image",
      mime: "image/jpeg",
      size_bytes: 1234,
    });
    expect(t.signedUrl).toHaveBeenCalledWith(`${SHOP}/${MSG}`, 300, undefined);
  });
  it("makes a document a download", async () => {
    const t = setup(stored({ kind: "document", mime: "application/pdf" }));
    await t.service.link(USER, SHOP, CONV, MSG);
    expect(t.signedUrl).toHaveBeenCalledWith(`${SHOP}/${MSG}`, 300, "file");
  });
  it("answers 404 for no file, a file marked for deletion and a deleted file, without signing", async () => {
    for (const row of [
      null,
      stored({ file_state: "pending_delete" }),
      stored({ file_state: "deleted" }),
    ]) {
      const t = setup(row);
      await expect(t.service.link(USER, SHOP, CONV, MSG)).rejects.toMatchObject({
        status: 404,
        code: "media_not_found",
      });
      expect(t.signedUrl).not.toHaveBeenCalled();
    }
  });
  it("answers 503 when the storage cannot be reached", async () => {
    const t = setup(stored(), () => Promise.reject(new StorageError("unavailable", 503)));
    await expect(t.service.link(USER, SHOP, CONV, MSG)).rejects.toMatchObject({
      status: 503,
      code: "media_unavailable",
    });
  });
});
