import { describe, expect, it } from "vitest";
import type { Queryable, TxRunner } from "../../../db/pool.js";
import type { HttpError } from "../../../problem.js";
import type { NotesRepo } from "./repo.js";
import { createNotesService } from "./service.js";

// Phase 136: the notes service with in-memory stand-ins.
const USER = "11111111-1111-4111-8111-111111111111";
const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CONV = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const q = {} as Queryable;
function make() {
  const txCalls: string[] = [];
  const listed: unknown[][] = [];
  const tx = {
    inShopTx: async (u: string, s: string, fn: (q: Queryable) => Promise<unknown>) => {
      txCalls.push(`${u} ${s}`);
      return fn(q);
    },
  } as unknown as TxRunner;
  const repo: NotesRepo = {
    list: async (_q, s, c, l) => {
      listed.push([s, c, l]);
      return [
        {
          id: "n1",
          conversationId: c,
          kind: "note" as const,
          text: "Prefers Urdu.",
          createdAt: "2026-12-17T10:00:00.000Z",
        },
      ];
    },
  };
  return { s: createNotesService({ tx, repo }), txCalls, listed };
}

describe("notes service", () => {
  it("lists in a shop transaction of the person, with the shop and conversation passed on", async () => {
    const { s, txCalls, listed } = make();
    expect(await s.list(USER, SHOP, CONV)).toHaveLength(1);
    expect(txCalls).toEqual([`${USER} ${SHOP}`]);
    expect(listed).toEqual([[SHOP, CONV, 50]]);
  });
  it("keeps the page size from 1 to 100", async () => {
    const { s, listed } = make();
    await s.list(USER, SHOP, CONV, 0);
    await s.list(USER, SHOP, CONV, 500);
    expect(listed.map((l) => l[2])).toEqual([1, 100]);
  });
  it("a bad conversation id is a plain 404 and touches nothing", async () => {
    const { s, txCalls } = make();
    await expect(s.list(USER, SHOP, "nope")).rejects.toMatchObject({
      status: 404,
      code: "conversation_not_found",
    } satisfies Partial<HttpError>);
    expect(txCalls).toHaveLength(0);
  });
});
