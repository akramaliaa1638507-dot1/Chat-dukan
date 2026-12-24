import { pino } from "pino";
import { describe, expect, it } from "vitest";
import type { Queryable } from "../../db/pool.js";
import { runMediaDeleteSweep } from "./delete-sweep.js";
import { passTx } from "./media-test-support.js";
import type { MediaRepo, PendingRow } from "./repo.js";
import { StorageError } from "./storage.js";
import type { MediaStorage } from "./storage.js";

const SHOP_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SHOP_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const logger = pino({ level: "silent" });

function setup(pending: Record<string, PendingRow[]>, failPaths: string[] = []) {
  const removed: string[] = [];
  const marked: string[] = [];
  const dropped: string[][] = [];
  const state = new Map(Object.entries(pending).map(([k, v]) => [k, [...v]]));
  const repo = {
    shopsWithPending: (_q: Queryable, after: string | null) =>
      Promise.resolve(
        [...state.entries()]
          .filter(([k, v]) => v.length > 0 && (after === null || k > after))
          .map(([k]) => k)
          .sort(),
      ),
    listPending: (_q: Queryable, shopId: string, limit: number) =>
      Promise.resolve((state.get(shopId) ?? []).slice(0, limit)),
    markDeleted: (_q: Queryable, shopId: string, id: string) => {
      state.set(
        shopId,
        (state.get(shopId) ?? []).filter((r) => r.id !== id),
      );
      marked.push(id);
      return Promise.resolve(true);
    },
    dropOrphans: (_q: Queryable, _s: string, ids: string[]) => {
      dropped.push(ids);
      return Promise.resolve(ids.length);
    },
  } as unknown as MediaRepo;
  const storage: MediaStorage = {
    ensureBucket: () => Promise.resolve(),
    upload: () => Promise.resolve(),
    remove: (path) => {
      if (failPaths.includes(path)) return Promise.reject(new StorageError("unavailable", 503));
      removed.push(path);
      return Promise.resolve();
    },
    signedUrl: () => Promise.resolve("x"),
  };
  const run = () =>
    runMediaDeleteSweep(
      { tx: passTx, repo, storage },
      { signal: new AbortController().signal, logger },
    );
  return { run, removed, marked, dropped };
}

describe("media delete sweep", () => {
  it("deletes the file first, then marks the row, shop by shop", async () => {
    const t = setup({
      [SHOP_A]: [
        { id: "1", storage_path: `${SHOP_A}/m1` },
        { id: "2", storage_path: `${SHOP_A}/m2` },
      ],
      [SHOP_B]: [{ id: "3", storage_path: `${SHOP_B}/m3` }],
    });
    expect(await t.run()).toEqual({ shops: 2, files: 3, rows: 3, failedFiles: 0, failedShops: 0 });
    expect(t.removed).toEqual([`${SHOP_A}/m1`, `${SHOP_A}/m2`, `${SHOP_B}/m3`]);
    expect(t.marked).toEqual(["1", "2", "3"]);
    expect(t.dropped).toEqual([["1", "2"], ["3"]]);
  });

  it("leaves a row marked when its file could not be deleted, and goes on with the others", async () => {
    const t = setup(
      {
        [SHOP_A]: [
          { id: "1", storage_path: `${SHOP_A}/bad` },
          { id: "2", storage_path: `${SHOP_A}/ok` },
        ],
      },
      [`${SHOP_A}/bad`],
    );
    const r = await t.run();
    expect(r).toMatchObject({ files: 1, rows: 1, failedFiles: 1 });
    expect(t.marked).toEqual(["2"]);
  });

  it("does nothing when no shop has files to delete", async () => {
    expect(await setup({}).run()).toEqual({
      shops: 0,
      files: 0,
      rows: 0,
      failedFiles: 0,
      failedShops: 0,
    });
  });

  it("stops at once when the worker is shutting down", async () => {
    const t = setup({ [SHOP_A]: [{ id: "1", storage_path: `${SHOP_A}/m1` }] });
    const ac = new AbortController();
    ac.abort();
    const r = await runMediaDeleteSweep(
      {
        tx: passTx,
        repo: { shopsWithPending: () => Promise.resolve([SHOP_A]) } as unknown as MediaRepo,
        storage: {} as MediaStorage,
      },
      { signal: ac.signal, logger },
    );
    expect(r.files).toBe(0);
    expect(t.removed).toHaveLength(0);
  });
});
