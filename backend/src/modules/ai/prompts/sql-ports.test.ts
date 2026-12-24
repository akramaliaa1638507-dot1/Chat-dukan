import { describe, expect, it } from "vitest";
import { getActivePrompts } from "./sql-ports.js";
import { hashPromptText } from "./text-hash.js";
import type { Queryable, TxRunner } from "../../../db/pool.js";

const SHOP = "22222222-2222-4222-8222-222222222222";
const ID1 = "33333333-3333-4333-8333-333333333333";
const ID2 = "44444444-4444-4444-8444-444444444444";

function fakeTx(answer: () => unknown): {
  tx: TxRunner;
  calls: { sql: string; values: unknown[] | undefined; shop: string | null }[];
} {
  const calls: { sql: string; values: unknown[] | undefined; shop: string | null }[] = [];
  const run = async <T>(shop: string | null, fn: (q: Queryable) => Promise<T>): Promise<T> => {
    const q: Queryable = {
      query: async (sql: string, values?: unknown[]) => {
        calls.push({ sql, values, shop });
        const v = answer();
        if (v instanceof Error) throw v;
        return { rows: [{ p: v }] as never[], rowCount: 1 };
      },
    };
    return fn(q);
  };
  const tx: TxRunner = {
    inUserTx: () => {
      throw new Error("not used");
    },
    inShopTx: () => {
      throw new Error("not used");
    },
    inJobTx: run,
    inAgentTx: () => {
      throw new Error("not used");
    },
  };
  return { tx, calls };
}

const text = "You are the shop assistant. Answer in the customer's language.";
const good = (content = text, hash = hashPromptText(content)) => ({
  id: ID1,
  version: 3,
  content,
  content_hash: hash,
  output_schema_key: "reply_v1",
});

describe("getActivePrompts", () => {
  it("returns the shared and the shop prompt, asks in the shop's own transaction", async () => {
    const { tx, calls } = fakeTx(() => ({
      shared: good(),
      shop: { ...good("Shop rule: no discounts."), id: ID2, version: 1 },
    }));
    const r = await getActivePrompts(tx, {
      shopId: SHOP,
      task: "customer_reply",
      agentKind: "customer_chat",
    });
    expect(r?.shared?.version).toBe(3);
    expect(r?.shared?.outputSchemaKey).toBe("reply_v1");
    expect(r?.shop?.id).toBe(ID2);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.shop).toBe(SHOP);
    expect(calls[0]?.values).toEqual([SHOP, "customer_reply", "customer_chat"]);
  });

  it("a missing shop prompt is fine (null), a missing shared prompt is reported as null for the caller to refuse", async () => {
    const { tx } = fakeTx(() => ({ shared: null, shop: null }));
    const r = await getActivePrompts(tx, {
      shopId: SHOP,
      task: "customer_reply",
      agentKind: "customer_chat",
    });
    expect(r).toEqual({ shared: null, shop: null });
  });

  it("fails closed: database error, null answer, odd answer", async () => {
    const q = { shopId: SHOP, task: "customer_reply", agentKind: "customer_chat" as const };
    expect(await getActivePrompts(fakeTx(() => new Error("db down")).tx, q)).toBeNull();
    expect(await getActivePrompts(fakeTx(() => null).tx, q)).toBeNull();
    expect(
      await getActivePrompts(fakeTx(() => ({ shared: { id: "nope" }, shop: null })).tx, q),
    ).toBeNull();
    expect(await getActivePrompts(fakeTx(() => "text").tx, q)).toBeNull();
  });

  it("refuses a prompt whose text does not match its hash (the whole answer, not just that prompt)", async () => {
    const { tx } = fakeTx(() => ({ shared: good(text, "a".repeat(64)), shop: null }));
    expect(
      await getActivePrompts(tx, {
        shopId: SHOP,
        task: "customer_reply",
        agentKind: "customer_chat",
      }),
    ).toBeNull();
    const t2 = fakeTx(() => ({
      shared: good(),
      shop: good("tampered", hashPromptText("original")),
    }));
    expect(
      await getActivePrompts(t2.tx, {
        shopId: SHOP,
        task: "customer_reply",
        agentKind: "customer_chat",
      }),
    ).toBeNull();
  });

  it("does not ask the database for a bad task name or a wrong shop and kind pairing", async () => {
    const { tx, calls } = fakeTx(() => ({ shared: good(), shop: null }));
    expect(
      await getActivePrompts(tx, { shopId: SHOP, task: "Bad Name", agentKind: "customer_chat" }),
    ).toBeNull();
    expect(
      await getActivePrompts(tx, {
        shopId: null,
        task: "customer_reply",
        agentKind: "customer_chat",
      }),
    ).toBeNull();
    expect(
      await getActivePrompts(tx, {
        shopId: SHOP,
        task: "weekly_report",
        agentKind: "company_assistant",
      }),
    ).toBeNull();
    expect(
      await getActivePrompts(tx, {
        shopId: SHOP,
        task: "customer_reply",
        agentKind: "hacker" as never,
      }),
    ).toBeNull();
    expect(calls).toHaveLength(0);
    // the company assistant is asked without a shop
    expect(
      (
        await getActivePrompts(tx, {
          shopId: null,
          task: "weekly_report",
          agentKind: "company_assistant",
        })
      )?.shared?.version,
    ).toBe(3);
    expect(calls).toHaveLength(1);
  });
});

describe("hashPromptText", () => {
  it("is sha256 of the UTF-8 text (known value) and sees every character", () => {
    expect(hashPromptText("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    expect(hashPromptText("اردو")).not.toBe(hashPromptText("اردو "));
  });
});
