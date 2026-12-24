import { describe, expect, it } from "vitest";
import { createCircuitBreaker } from "./circuit-breaker.js";

const make = (o: { threshold?: number } = {}) => {
  let t = 1_000_000;
  const breaker = createCircuitBreaker({
    threshold: o.threshold ?? 3,
    windowMs: 60_000,
    openMs: 30_000,
    now: () => t,
  });
  return { breaker, advance: (ms: number) => void (t += ms) };
};

describe("circuit breaker", () => {
  it("stays closed below the threshold and opens at it", () => {
    const { breaker } = make();
    breaker.failure("a");
    breaker.failure("a");
    expect(breaker.allow("a")).toBe(true);
    breaker.failure("a");
    expect(breaker.state("a")).toBe("open");
    expect(breaker.allow("a")).toBe(false);
  });

  it("counts only failures inside the window", () => {
    const { breaker, advance } = make();
    breaker.failure("a");
    breaker.failure("a");
    advance(61_000);
    breaker.failure("a");
    expect(breaker.state("a")).toBe("closed");
  });

  it("keeps keys apart", () => {
    const { breaker } = make({ threshold: 1 });
    breaker.failure("openai:m1");
    expect(breaker.allow("openai:m1")).toBe(false);
    expect(breaker.allow("openai:m2")).toBe(true);
    expect(breaker.allow("gemini:m1")).toBe(true);
  });

  it("lets ONE probe through after the open time; a success closes it", () => {
    const { breaker, advance } = make({ threshold: 1 });
    breaker.failure("a");
    advance(30_001);
    expect(breaker.state("a")).toBe("half_open");
    expect(breaker.allow("a")).toBe(true);
    expect(breaker.allow("a")).toBe(false);
    breaker.success("a");
    expect(breaker.state("a")).toBe("closed");
    expect(breaker.allow("a")).toBe(true);
  });

  it("a failed probe opens it again for a full open time", () => {
    const { breaker, advance } = make({ threshold: 1 });
    breaker.failure("a");
    advance(30_001);
    expect(breaker.allow("a")).toBe(true);
    breaker.failure("a");
    expect(breaker.allow("a")).toBe(false);
    advance(29_000);
    expect(breaker.allow("a")).toBe(false);
    advance(2_000);
    expect(breaker.allow("a")).toBe(true);
  });
});
