import { describe, expect, it } from "vitest";
import { JOB_TYPES } from "../isolation/registry.js";
import {
  CLAIM_MAX_ATTEMPTS,
  QUEUES,
  leaseSecondsFor,
  outboxPayloadSchema,
  rowJobDataSchema,
} from "./catalog.js";
import { createOutboxHandlerRegistry, createWebhookHandlerRegistry } from "./registry.js";

const noop = () => Promise.resolve();

describe("catalog", () => {
  it("queue names are unique and equal the job types of the isolation registry", () => {
    const names = QUEUES.map((q) => q.name);
    expect(new Set(names).size).toBe(names.length);
    expect([...names].sort()).toEqual([...JOB_TYPES].sort());
  });
  it("every scheduled queue has a cron, every other queue is shop scoped", () => {
    for (const q of QUEUES) {
      if (q.source === "schedule") expect(q.cron, q.name).toMatch(/^\S+ \S+ \S+ \S+ \S+$/);
      else expect(q.scope, q.name).toBe("shop");
    }
  });
  it("the row lease is longer than the job timeout, so pg-boss gives up before the row can be leased again", () => {
    for (const q of QUEUES) expect(leaseSecondsFor(q)).toBeGreaterThan(q.timeoutSeconds);
  });
  it("job data is exactly { eventId, shopId } and nothing else", () => {
    const ok = {
      eventId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      shopId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    };
    expect(rowJobDataSchema.safeParse(ok).success).toBe(true);
    expect(rowJobDataSchema.safeParse({ ...ok, text: "hello" }).success).toBe(false);
    expect(rowJobDataSchema.safeParse({ eventId: "x", shopId: ok.shopId }).success).toBe(false);
  });
  it("an outbox payload is flat and short: ids and flags, never a message", () => {
    expect(
      outboxPayloadSchema.safeParse({ agentId: "a", n: 3, flag: true, none: null }).success,
    ).toBe(true);
    expect(outboxPayloadSchema.safeParse({ text: "x".repeat(101) }).success).toBe(false);
    expect(outboxPayloadSchema.safeParse({ nested: { a: 1 } }).success).toBe(false);
    expect(outboxPayloadSchema.safeParse({ list: ["a"] }).success).toBe(false);
  });
});

describe("outbox handler registry", () => {
  it("accepts a normal handler and defaults the queue and the retry policy", () => {
    const r = createOutboxHandlerRegistry([{ eventType: "order.accepted", handler: noop }]);
    expect(r.get("order.accepted")?.queue).toBe("outbox.deliver");
    expect(r.get("order.accepted")?.retry.maxAttempts).toBe(8);
    expect(r.get("nothing")).toBeUndefined();
  });
  it("refuses a bad event type, a duplicate, a wrong queue and a policy the claim could never reach", () => {
    expect(() => createOutboxHandlerRegistry([{ eventType: "Bad Type", handler: noop }])).toThrow();
    expect(() =>
      createOutboxHandlerRegistry([
        { eventType: "a.b", handler: noop },
        { eventType: "a.b", handler: noop },
      ]),
    ).toThrow(/twice/);
    expect(() =>
      createOutboxHandlerRegistry([
        { eventType: "a.b", queue: "maintenance.stock_expire", handler: noop },
      ]),
    ).toThrow(/outbox queue/);
    expect(() =>
      createOutboxHandlerRegistry([
        {
          eventType: "a.b",
          retry: { maxAttempts: CLAIM_MAX_ATTEMPTS + 1, baseSeconds: 5, capSeconds: 10 },
          handler: noop,
        },
      ]),
    ).toThrow(/never be reached/);
  });
  it("agent.run must use the agent queue and be marked ai; ai types are held back by the emergency switch", () => {
    expect(() =>
      createOutboxHandlerRegistry([{ eventType: "agent.run", handler: noop }]),
    ).toThrow();
    expect(() =>
      createOutboxHandlerRegistry([{ eventType: "x.y", queue: "agent.run", handler: noop }]),
    ).toThrow(/ai/);
    const r = createOutboxHandlerRegistry([
      { eventType: "agent.run", queue: "agent.run", ai: true, handler: noop },
      { eventType: "ai.draft", ai: true, handler: noop },
    ]);
    expect([...r.aiEventTypes()].sort()).toEqual(["agent.run", "ai.draft"]);
    expect(createOutboxHandlerRegistry([]).aiEventTypes()).toEqual(["agent.run"]);
  });
});

describe("webhook handler registry", () => {
  it("accepts a provider once and refuses a bad or repeated key", () => {
    const r = createWebhookHandlerRegistry([{ providerKey: "test_hook", handler: noop }]);
    expect(r.keys()).toEqual(["test_hook"]);
    expect(() => createWebhookHandlerRegistry([{ providerKey: "Bad", handler: noop }])).toThrow();
    expect(() =>
      createWebhookHandlerRegistry([
        { providerKey: "ab", handler: noop },
        { providerKey: "ab", handler: noop },
      ]),
    ).toThrow(/twice/);
  });
});
