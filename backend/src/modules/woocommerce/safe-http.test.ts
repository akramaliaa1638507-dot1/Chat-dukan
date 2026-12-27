import { describe, expect, it } from "vitest";
import { isPublicAddress, safeGet } from "./safe-http.js";

describe("outgoing address guard", () => {
  it("allows public addresses only", () => {
    for (const ok of ["8.8.8.8", "93.184.216.34", "2606:4700:4700::1111"]) expect(isPublicAddress(ok)).toBe(true);
    for (const bad of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "::ffff:127.0.0.1", "fd00::1", "fe80::1", "64:ff9b::7f00:1", "2002:7f00:1::", "nonsense"]) {
      expect(isPublicAddress(bad)).toBe(false);
    }
  });
  it("refuses plain http and bare addresses", async () => {
    await expect(safeGet("http://example.com", {})).rejects.toThrow();
    await expect(safeGet("https://127.0.0.1", {})).rejects.toThrow();
  });
});
