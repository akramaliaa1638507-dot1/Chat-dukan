import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { SecretsError, parseKeyRing } from "./keyring.js";

const k = () => randomBytes(32).toString("base64");

describe("parseKeyRing", () => {
  it("reads several keys and finds the active one", () => {
    const a = k();
    const b = k();
    const ring = parseKeyRing(`main:1:${a}, main:2:${b}`, "main:2");
    expect(ring.active.id).toBe("main");
    expect(ring.active.version).toBe(2);
    expect(ring.active.key.toString("base64")).toBe(b);
    expect(ring.find("main", 1)?.key.toString("base64")).toBe(a);
    expect(ring.find("main", 3)).toBeUndefined();
    expect(ring.find("other", 1)).toBeUndefined();
  });

  it("describe() has labels only, never key bytes", () => {
    const a = k();
    const ring = parseKeyRing(`main:1:${a}`, "main:1");
    const text = JSON.stringify(ring.describe());
    expect(text).not.toContain(a);
    expect(ring.describe()).toEqual([{ id: "main", version: 1, active: true }]);
  });

  const bad: [string, string, string][] = [
    ["empty list", "", "main:1"],
    ["missing parts", "main:1", "main:1"],
    ["too many parts", `main:1:${k()}:x`, "main:1"],
    ["upper case id", `Main:1:${k()}`, "Main:1"],
    ["version 0", `main:0:${k()}`, "main:0"],
    ["version with leading zero", `main:01:${k()}`, "main:01"],
    ["version not a number", `main:x:${k()}`, "main:x"],
    ["not base64", "main:1:***not base64***", "main:1"],
    ["31 bytes", `main:1:${randomBytes(31).toString("base64")}`, "main:1"],
    ["33 bytes", `main:1:${randomBytes(33).toString("base64")}`, "main:1"],
    ["active key missing", `main:1:${k()}`, "main:2"],
    ["empty active", `main:1:${k()}`, ""],
  ];
  for (const [name, keys, active] of bad) {
    it(`refuses: ${name}`, () => {
      expect(() => parseKeyRing(keys, active)).toThrow(SecretsError);
    });
  }

  it("refuses the same id and version twice", () => {
    expect(() => parseKeyRing(`main:1:${k()},main:1:${k()}`, "main:1")).toThrow(SecretsError);
  });

  it("never puts key text into an error message", () => {
    const secret = randomBytes(31).toString("base64"); // wrong length on purpose
    try {
      parseKeyRing(`main:1:${secret}`, "main:1");
      expect.unreachable("should have thrown");
    } catch (err) {
      expect(String((err as Error).message)).not.toContain(secret);
    }
  });
});
