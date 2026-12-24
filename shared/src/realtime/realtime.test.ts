import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  isProposalSignal,
  proposalsTopic,
  INBOX_LIVE_SAFETY_MS,
  INBOX_REFRESH_MS,
  SIGNAL_DELAY_MS,
  createSignalBatcher,
  inboxRefreshMs,
  inboxTopic,
  isLive,
  liveKey,
  setLive,
  targetsOf,
} from "./index.js";

const id = "a0000000-0000-4000-8000-0000000000d1";
/** The sorted targets of one call of a mocked flush function. */
const called = (f: { mock: { calls: unknown[][] } }, n = 0): unknown[] =>
  [...((f.mock.calls[n]?.[0] as ReadonlySet<string> | undefined) ?? [])].sort();

describe("inboxTopic", () => {
  it("is shop:<id>:inbox, the exact shape the database policy accepts", () => {
    const shop = "11111111-2222-4333-8444-555555555555";
    expect(inboxTopic(shop)).toBe(`shop:${shop}:inbox`);
    expect(inboxTopic(shop)).toMatch(
      /^shop:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:inbox$/,
    );
  });
});

describe("targetsOf", () => {
  it("a message or a conversation change refreshes the inbox", () => {
    expect(targetsOf({ kind: "message", id })).toEqual(["conversations"]);
    expect(targetsOf({ kind: "conversation", id })).toEqual(["conversations"]);
  });
  it("a customer change refreshes the customers and the inbox", () => {
    expect([...targetsOf({ kind: "customer", id })].sort()).toEqual(["conversations", "customers"]);
  });
  it("a signal that does not look right refreshes everything instead of being ignored or trusted", () => {
    for (const bad of [
      null,
      undefined,
      "x",
      5,
      {},
      { kind: "other", id },
      { kind: "message" },
      { kind: "message", id: "not-a-uuid" },
    ]) {
      expect([...targetsOf(bad)].sort(), JSON.stringify(bad)).toEqual([
        "conversations",
        "customers",
      ]);
    }
  });
});

describe("createSignalBatcher", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("joins signals that arrive close together into one refresh", () => {
    const flush = vi.fn();
    const b = createSignalBatcher(SIGNAL_DELAY_MS, flush);
    b.push({ kind: "message", id });
    b.push({ kind: "conversation", id });
    vi.advanceTimersByTime(SIGNAL_DELAY_MS - 1);
    expect(flush).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(flush).toHaveBeenCalledTimes(1);
    expect(called(flush)).toEqual(["conversations"]);
  });

  it("collects the targets of different signals", () => {
    const flush = vi.fn();
    const b = createSignalBatcher(SIGNAL_DELAY_MS, flush);
    b.push({ kind: "message", id });
    b.push({ kind: "customer", id });
    vi.advanceTimersByTime(SIGNAL_DELAY_MS);
    expect(called(flush)).toEqual(["conversations", "customers"]);
  });

  it("starts a new wait after a refresh", () => {
    const flush = vi.fn();
    const b = createSignalBatcher(SIGNAL_DELAY_MS, flush);
    b.push({ kind: "message", id });
    vi.advanceTimersByTime(SIGNAL_DELAY_MS);
    b.push({ kind: "message", id });
    vi.advanceTimersByTime(SIGNAL_DELAY_MS);
    expect(flush).toHaveBeenCalledTimes(2);
  });

  it("flushAll refreshes everything at once and leaves no timer behind", () => {
    const flush = vi.fn();
    const b = createSignalBatcher(SIGNAL_DELAY_MS, flush);
    b.push({ kind: "message", id });
    b.flushAll();
    expect(flush).toHaveBeenCalledTimes(1);
    expect(called(flush)).toEqual(["conversations", "customers"]);
    vi.advanceTimersByTime(SIGNAL_DELAY_MS * 5);
    expect(flush).toHaveBeenCalledTimes(1);
  });

  it("cancel drops what is waiting", () => {
    const flush = vi.fn();
    const b = createSignalBatcher(SIGNAL_DELAY_MS, flush);
    b.push({ kind: "message", id });
    b.cancel();
    vi.advanceTimersByTime(SIGNAL_DELAY_MS * 5);
    expect(flush).not.toHaveBeenCalled();
  });
});

describe("live status and polling", () => {
  it("polls every 15 seconds until the live channel is connected, then every 60 seconds", () => {
    const key = liveKey("user-1", "shop-1");
    expect(inboxRefreshMs("user-1", "shop-1")).toBe(INBOX_REFRESH_MS);
    setLive(key, true);
    expect(isLive(key)).toBe(true);
    expect(inboxRefreshMs("user-1", "shop-1")).toBe(INBOX_LIVE_SAFETY_MS);
    setLive(key, false);
    expect(inboxRefreshMs("user-1", "shop-1")).toBe(INBOX_REFRESH_MS);
  });

  it("is per person and per shop", () => {
    setLive(liveKey("user-1", "shop-1"), true);
    expect(inboxRefreshMs("user-2", "shop-1")).toBe(INBOX_REFRESH_MS);
    expect(inboxRefreshMs("user-1", "shop-2")).toBe(INBOX_REFRESH_MS);
    setLive(liveKey("user-1", "shop-1"), false);
  });

  it("polls fast when the person or the shop is not known yet", () => {
    expect(inboxRefreshMs(null, "shop-1")).toBe(INBOX_REFRESH_MS);
    expect(inboxRefreshMs("user-1", null)).toBe(INBOX_REFRESH_MS);
  });
});

describe("proposal signals (phase 86)", () => {
  it("the topic is shop:<id>:proposals, the exact shape the database policy accepts", () => {
    const shop = "11111111-2222-4333-8444-555555555555";
    expect(proposalsTopic(shop)).toBe(`shop:${shop}:proposals`);
    expect(proposalsTopic(shop)).toMatch(
      /^shop:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:proposals$/,
    );
  });
  it("accepts only a kind and a uuid", () => {
    expect(isProposalSignal({ kind: "proposal", id })).toBe(true);
    for (const bad of [
      null,
      undefined,
      "x",
      5,
      {},
      { kind: "message", id },
      { kind: "proposal" },
      { kind: "proposal", id: "no" },
    ])
      expect(isProposalSignal(bad), JSON.stringify(bad)).toBe(false);
  });
});
