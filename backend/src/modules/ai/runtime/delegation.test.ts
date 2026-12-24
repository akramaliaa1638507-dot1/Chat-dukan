import { describe, expect, it } from "vitest";
import { MAX_DELEGATION_DEPTH, checkHandoff } from "./delegation.js";
import type { ChainAgent } from "./delegation.js";

// Phase 33A-3c-2: the hand-off rules, pure.
const SHOP = "11111111-1111-4111-8111-111111111111";
const OTHER = "99999999-9999-4999-8999-999999999999";
const id = (n: number) => `0000000${n}-0000-4000-8000-000000000000`;
const agent = (n: number, over: Partial<ChainAgent> = {}): ChainAgent => ({
  agentId: id(n),
  shopId: SHOP,
  kind: "merchant_assistant",
  ...over,
});
const customer = (n: number, over: Partial<ChainAgent> = {}): ChainAgent =>
  agent(n, { kind: "customer_chat", ...over });
const company = (n: number, over: Partial<ChainAgent> = {}): ChainAgent =>
  agent(n, { kind: "company_assistant", shopId: null, ...over });

describe("checkHandoff", () => {
  it("allows a short hand-off inside one shop", () => {
    expect(checkHandoff([agent(1)], agent(2))).toBeNull();
    expect(MAX_DELEGATION_DEPTH).toBe(3);
    expect(checkHandoff([agent(1), agent(2)], agent(3))).toBeNull();
  });
  it("refuses a target that is already in the chain: handing to yourself, back to the start, or round a loop", () => {
    expect(checkHandoff([agent(1)], agent(1))).toBe("circular");
    expect(checkHandoff([agent(1), agent(2)], agent(1))).toBe("circular");
    expect(checkHandoff([agent(1), agent(2)], agent(2))).toBe("circular");
  });
  it("refuses a chain longer than the limit, even for a new agent", () => {
    expect(checkHandoff([agent(1), agent(2), agent(3)], agent(4))).toBe("too_deep");
  });
  it("refuses an empty chain and a chain that already repeats an agent", () => {
    expect(checkHandoff([], agent(1))).toBe("bad_chain");
    expect(checkHandoff([agent(1), agent(1)], agent(2))).toBe("bad_chain");
  });
  it("never crosses a shop or a scope, in either direction", () => {
    expect(checkHandoff([agent(1)], agent(2, { shopId: OTHER }))).toBe("other_shop");
    expect(checkHandoff([agent(1)], company(2))).toBe("other_shop");
    expect(checkHandoff([company(1)], agent(2))).toBe("other_shop");
    expect(checkHandoff([agent(1), agent(2, { shopId: OTHER })], agent(3))).toBe("other_shop");
    expect(checkHandoff([company(1)], company(2))).toBeNull();
  });
  it("a chain started by a customer message never reaches another kind of agent", () => {
    expect(checkHandoff([customer(1)], agent(2))).toBe("customer_root");
    expect(checkHandoff([customer(1)], company(2, { shopId: SHOP }))).toBe("customer_root");
  });
  it("only a customer message starts the customer chat agent", () => {
    expect(checkHandoff([agent(1)], customer(2))).toBe("customer_target");
    expect(checkHandoff([company(1)], customer(2, { shopId: null }))).toBe("customer_target");
  });
  it("the first failing rule is the reason (a loop is reported as a loop, not as a deep chain)", () => {
    expect(checkHandoff([agent(1), agent(2), agent(3)], agent(1))).toBe("circular");
    expect(checkHandoff([agent(1), agent(2), agent(3)], agent(4, { shopId: OTHER }))).toBe(
      "too_deep",
    );
  });
});
