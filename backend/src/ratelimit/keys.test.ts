import { describe, expect, it } from "vitest";
import { normalizeIp, principalKey } from "./keys.js";

describe("normalizeIp", () => {
  it("keeps IPv4 and unwraps IPv4-mapped IPv6", () => {
    expect(normalizeIp("203.0.113.7")).toBe("203.0.113.7");
    expect(normalizeIp("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(normalizeIp("::FFFF:203.0.113.7")).toBe("203.0.113.7");
  });
  it("makes one key per IPv6 /64", () => {
    const a = normalizeIp("2001:db8:1:2:aaaa:bbbb:cccc:dddd");
    const b = normalizeIp("2001:0db8:0001:0002::1");
    expect(a).toBe("v6:2001:0db8:0001:0002");
    expect(b).toBe(a);
    expect(normalizeIp("2001:db8:1:3::1")).not.toBe(a);
  });
  it("expands compressed forms", () => {
    expect(normalizeIp("::1")).toBe("v6:0000:0000:0000:0000");
    expect(normalizeIp("fe80::1%eth0")).toBe("v6:fe80:0000:0000:0000");
    expect(normalizeIp("2001:db8::")).toBe("v6:2001:0db8:0000:0000");
  });
  it("handles missing and odd input without throwing", () => {
    expect(normalizeIp(undefined)).toBe("unknown");
    expect(normalizeIp("")).toBe("unknown");
    expect(normalizeIp("not an ip")).toBe("not an ip");
    expect(normalizeIp("1:2:3:4:5:6:7:8:9")).toBe("1:2:3:4:5:6:7:8:9");
    expect(normalizeIp("x".repeat(300)).length).toBe(64);
  });
});

describe("principalKey", () => {
  it("names the principal kinds", () => {
    expect(principalKey("user", "u1")).toBe("user:u1");
    expect(principalKey("agent", "a1")).toBe("agent:a1");
    expect(principalKey("scope", "platform")).toBe("scope:platform");
  });
});
