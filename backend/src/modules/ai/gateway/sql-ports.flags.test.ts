import { describe, expect, it } from "vitest";
import type { Queryable, TxRunner } from "../../../db/pool.js";
import type { AiCallContext } from "./types.js";
import { pgGatewayPorts } from "./sql-ports.js";

const SHOP = "11111111-1111-4111-8111-111111111111";
const ctx = (agentKind: AiCallContext["agentKind"]): AiCallContext =>
  ({
    scope: agentKind === "company_assistant" ? "platform" : "shop",
    agentKind,
    agentId: "a",
    shopId: agentKind === "company_assistant" ? null : SHOP,
  }) as AiCallContext;

function setup(flagAnswers: Record<string, boolean>) {
  const asked: { key: string; shopId?: string | null }[] = [];
  let txCalls = 0;
  const tx = {
    inJobTx: async () => (txCalls++, false),
    inUserTx: async () => {
      throw new Error("no");
    },
    inShopTx: async () => {
      throw new Error("no");
    },
    inAgentTx: async () => {
      throw new Error("no");
    },
  } as unknown as TxRunner;
  const flags = {
    isEnabled: async (key: string, c?: { shopId?: string | null }) => (
      asked.push({ key, shopId: c?.shopId }),
      flagAnswers[key] ?? true
    ),
  };
  const ports = pgGatewayPorts({ tx, disabledScopes: [], flags });
  return { ports, asked, txCalls: () => txCalls };
}
void (null as unknown as Queryable);

describe("AI gateway: feature flags (phase 147)", () => {
  it("a merchant assistant call is blocked when its flag is off, and the kill switch query is not even made", async () => {
    const s = setup({ "ai.merchant_assistant.enabled": false });
    expect(await s.ports.isBlocked(ctx("merchant_assistant"))).toBe(true);
    expect(s.asked).toEqual([{ key: "ai.merchant_assistant.enabled", shopId: SHOP }]);
    expect(s.txCalls()).toBe(0);
  });
  it("a company assistant call is blocked when its flag is off", async () => {
    const s = setup({ "ai.company_assistant.enabled": false });
    expect(await s.ports.isBlocked(ctx("company_assistant"))).toBe(true);
    expect(s.asked).toEqual([{ key: "ai.company_assistant.enabled", shopId: undefined }]);
  });
  it("flags on: the kill switches still decide", async () => {
    const s = setup({});
    expect(await s.ports.isBlocked(ctx("merchant_assistant"))).toBe(false);
    expect(s.txCalls()).toBe(1);
  });
  it("the customer chat agent is not covered by these flags", async () => {
    const s = setup({
      "ai.merchant_assistant.enabled": false,
      "ai.company_assistant.enabled": false,
    });
    expect(await s.ports.isBlocked(ctx("customer_chat"))).toBe(false);
    expect(s.asked).toEqual([]);
  });
  it("a flags error is an error of isBlocked (the gateway turns any error into blocked)", async () => {
    const tx = { inJobTx: async () => false } as unknown as TxRunner;
    const ports = pgGatewayPorts({
      tx,
      disabledScopes: [],
      flags: {
        isEnabled: async () => {
          throw new Error("db down");
        },
      },
    });
    await expect(ports.isBlocked(ctx("merchant_assistant"))).rejects.toThrow("db down");
  });
});
