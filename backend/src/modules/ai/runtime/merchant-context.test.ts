import { describe, expect, it } from "vitest";
import type { Queryable } from "../../../db/pool.js";
import type { OutboxJobContext } from "../../../jobs/registry.js";
import type { AssistantStore } from "./assistant-store.js";
import { MERCHANT_RULES, assistantThreadKey, createMerchantPrepare } from "./merchant-prepare.js";
import type { RunRow } from "./run-store.js";

const SHOP = "11111111-1111-4111-8111-111111111111";
const AGENT = "22222222-2222-4222-8222-222222222222";
const THREAD = "44444444-4444-4444-8444-444444444444";
const MSG = "55555555-5555-4555-8555-555555555555";
const USER = "66666666-6666-4666-8666-666666666666";
const C = {
  steps: 1,
  toolCalls: 0,
  toolAttempts: 0,
  inputTokens: 0,
  outputTokens: 0,
  costMicros: 0,
};
const run: RunRow = {
  id: "33333333-3333-4333-8333-333333333333",
  agentId: AGENT,
  shopId: SHOP,
  agentKind: "merchant_assistant",
  agentStatus: "active",
  principalUserId: USER,
  status: "running",
  triggerType: "merchant_message",
  triggerRef: MSG,
  threadKey: assistantThreadKey(THREAD),
  counters: C,
  attempts: 1,
};
const ctx = {
  shopId: SHOP,
  inTx: async <T>(fn: (q: Queryable) => Promise<T>) => fn({} as Queryable),
} as unknown as OutboxJobContext;
const store = (
  perms: string[],
): Pick<AssistantStore, "thread" | "message" | "earlier" | "permissions"> => ({
  thread: async () => ({ id: THREAD, agentId: AGENT, userId: USER, status: "open" }),
  message: async () => ({
    id: MSG,
    threadId: THREAD,
    seq: 1,
    role: "user",
    text: "how many products?",
  }),
  earlier: async () => [],
  permissions: async () => perms,
});

describe("merchant prepare with a shop context", () => {
  it("puts ONE backend line after the rules, built with the permissions read now, in the shop of the run", async () => {
    const asked: unknown[][] = [];
    const prepare = createMerchantPrepare({
      assistant: store(["ai.use", "catalog.read"]),
      context: {
        build: async (_q, shop, perms) => {
          asked.push([shop, [...perms]]);
          return "CTX";
        },
      },
    });
    const r = await prepare(ctx, run);
    expect(r?.history).toEqual([
      { role: "system", text: MERCHANT_RULES },
      { role: "system", text: "CTX" },
      { role: "user", text: "how many products?" },
    ]);
    expect(asked).toEqual([[SHOP, ["ai.use", "catalog.read"]]]);
  });
  it("builds no context for a run that is refused (no ai.use)", async () => {
    let called = false;
    const prepare = createMerchantPrepare({
      assistant: store(["catalog.read"]),
      context: {
        build: async () => {
          called = true;
          return "CTX";
        },
      },
    });
    expect(await prepare(ctx, run)).toBeNull();
    expect(called).toBe(false);
  });
  it("a failing context read fails the attempt: no answer without its context", async () => {
    const prepare = createMerchantPrepare({
      assistant: store(["ai.use"]),
      context: {
        build: async () => {
          throw new Error("read failed");
        },
      },
    });
    await expect(prepare(ctx, run)).rejects.toThrow("read failed");
  });
});

describe("merchant prepare with a memory line", () => {
  it("puts the memory as a `user` line (data, never a fact) after the context and before the person's words", async () => {
    const prepare = createMerchantPrepare({
      assistant: store(["ai.use"]),
      context: { build: async () => "CTX" },
      memory: { build: async (_q, shop) => (shop === SHOP ? "MEM" : null) },
    });
    const r = await prepare(ctx, run);
    expect(r?.history).toEqual([
      { role: "system", text: MERCHANT_RULES },
      { role: "system", text: "CTX" },
      { role: "user", text: "MEM" },
      { role: "user", text: "how many products?" },
    ]);
  });
  it("no live item: no memory line", async () => {
    const prepare = createMerchantPrepare({
      assistant: store(["ai.use"]),
      memory: { build: async () => null },
    });
    expect((await prepare(ctx, run))?.history.map((m) => m.role)).toEqual(["system", "user"]);
  });
  it("builds no memory for a refused run, and a failing read fails the attempt", async () => {
    let called = false;
    expect(
      await createMerchantPrepare({
        assistant: store(["catalog.read"]),
        memory: {
          build: async () => {
            called = true;
            return "MEM";
          },
        },
      })(ctx, run),
    ).toBeNull();
    expect(called).toBe(false);
    await expect(
      createMerchantPrepare({
        assistant: store(["ai.use"]),
        memory: {
          build: async () => {
            throw new Error("memory read failed");
          },
        },
      })(ctx, run),
    ).rejects.toThrow("memory read failed");
  });
});
