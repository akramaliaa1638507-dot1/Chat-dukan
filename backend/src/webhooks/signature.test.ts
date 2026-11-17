import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { CustomScheme, HmacScheme } from "./provider.js";
import { signForTest, verifyWebhook } from "./signature.js";

const SECRET = Buffer.from("a-long-enough-secret-1");
const OLD = Buffer.from("the-previous-secret-22");
const NOW = Date.UTC(2026, 10, 11, 10, 0, 0);
const ts = (offsetSec = 0) => String(Math.floor(NOW / 1000) + offsetSec);

const body: HmacScheme = {
  kind: "hmac",
  algorithm: "sha256",
  signatureHeader: "x-sig",
  encoding: "hex",
  signed: "body",
};
const stamped: HmacScheme = {
  ...body,
  prefix: "sha256=",
  signed: "timestamp_dot_body",
  timestamp: { header: "x-ts", unit: "seconds", toleranceSeconds: 300 },
};
const RAW = Buffer.from('{"id":"e1","note":"caf\u00e9 \u0627\u0631\u062f\u0648"}', "utf8");

const check = (
  scheme: HmacScheme,
  headers: Record<string, string | string[] | undefined>,
  raw: Buffer = RAW,
  secrets: Buffer[] = [SECRET],
) => verifyWebhook(scheme, secrets, raw, headers, NOW);

describe("HMAC over the body", () => {
  it("accepts the right signature, in hex of either case, over the exact bytes", () => {
    const sig = signForTest(body, SECRET, RAW);
    expect(check(body, { "x-sig": sig })).toEqual({ ok: true });
    expect(check(body, { "x-sig": sig.toUpperCase() })).toEqual({ ok: true });
  });

  it("accepts base64 and sha512 when the scheme says so", () => {
    const b64: HmacScheme = { ...body, encoding: "base64" };
    expect(check(b64, { "x-sig": signForTest(b64, SECRET, RAW) })).toEqual({ ok: true });
    const s512: HmacScheme = { ...body, algorithm: "sha512" };
    expect(check(s512, { "x-sig": signForTest(s512, SECRET, RAW) })).toEqual({ ok: true });
    expect(check(body, { "x-sig": signForTest(s512, SECRET, RAW) })).toMatchObject({
      ok: false,
      reason: "bad_signature",
    });
  });

  it("refuses a changed body, even by one byte or by whitespace", () => {
    const sig = signForTest(body, SECRET, RAW);
    expect(check(body, { "x-sig": sig }, Buffer.concat([RAW, Buffer.from(" ")]))).toMatchObject({
      ok: false,
      reason: "bad_signature",
    });
    expect(
      check(
        body,
        { "x-sig": sig },
        Buffer.from(JSON.stringify(JSON.parse(RAW.toString("utf8"))) + "\n"),
      ),
    ).toMatchObject({ ok: false });
    const flipped = Buffer.from(RAW);
    flipped[3] = (flipped[3] ?? 0) ^ 1;
    expect(check(body, { "x-sig": sig }, flipped)).toMatchObject({
      ok: false,
      reason: "bad_signature",
    });
  });

  it("refuses a wrong secret and an empty secret list (fail closed)", () => {
    const sig = signForTest(body, SECRET, RAW);
    expect(check(body, { "x-sig": sig }, RAW, [Buffer.from("another-secret-3333")])).toMatchObject({
      ok: false,
      reason: "bad_signature",
    });
    expect(check(body, { "x-sig": sig }, RAW, [])).toEqual({ ok: false, reason: "no_secret" });
  });

  it("accepts a signature made with the previous secret during a rotation, and refuses one made with neither", () => {
    const old = signForTest(body, OLD, RAW);
    expect(check(body, { "x-sig": old }, RAW, [SECRET, OLD])).toEqual({ ok: true });
    expect(check(body, { "x-sig": old }, RAW, [SECRET])).toMatchObject({ ok: false });
  });

  it("refuses a missing, empty, repeated, over long or badly encoded signature header without throwing", () => {
    const sig = signForTest(body, SECRET, RAW);
    expect(check(body, {})).toEqual({ ok: false, reason: "missing_signature" });
    expect(check(body, { "x-sig": "" })).toEqual({ ok: false, reason: "missing_signature" });
    expect(check(body, { "x-sig": [sig, sig] })).toEqual({
      ok: false,
      reason: "missing_signature",
    });
    expect(check(body, { "x-sig": "a".repeat(3000) })).toEqual({
      ok: false,
      reason: "missing_signature",
    });
    for (const bad of ["zz", "abc", "0g".repeat(32), sig.slice(0, -2), sig + "00", " " + sig]) {
      expect(check(body, { "x-sig": bad }), bad).toMatchObject({
        ok: false,
        reason: "bad_signature",
      });
    }
  });

  it("requires the prefix when one is configured", () => {
    const p: HmacScheme = { ...body, prefix: "sha256=" };
    const full = signForTest(p, SECRET, RAW);
    expect(check(p, { "x-sig": full })).toEqual({ ok: true });
    expect(check(p, { "x-sig": full.replace("sha256=", "") })).toMatchObject({
      ok: false,
      reason: "bad_signature",
    });
    expect(check(p, { "x-sig": full.replace("sha256=", "sha1=") })).toMatchObject({ ok: false });
  });

  it("an empty body can be signed and checked like any other", () => {
    const empty = Buffer.alloc(0);
    expect(check(body, { "x-sig": signForTest(body, SECRET, empty) }, empty)).toEqual({ ok: true });
  });
});

describe("replay window (signed timestamp)", () => {
  const sign = (t: string, secret: Buffer = SECRET) => signForTest(stamped, secret, RAW, t);

  it("accepts a fresh timestamp, also slightly in the past or the future", () => {
    for (const off of [0, -299, 299])
      expect(check(stamped, { "x-sig": sign(ts(off)), "x-ts": ts(off) }), String(off)).toEqual({
        ok: true,
      });
  });

  it("refuses an old or far future timestamp even though the signature is valid", () => {
    for (const off of [-301, -3600, 301, 86_400])
      expect(check(stamped, { "x-sig": sign(ts(off)), "x-ts": ts(off) }), String(off)).toEqual({
        ok: false,
        reason: "stale",
      });
  });

  it("a timestamp that was changed after signing makes the signature invalid (the timestamp is part of the signed text)", () => {
    const old = sign(ts(-3600));
    expect(check(stamped, { "x-sig": old, "x-ts": ts(0) })).toMatchObject({
      ok: false,
      reason: "bad_signature",
    });
  });

  it("says stale only for a valid signature: a forger learns nothing from the clock", () => {
    expect(
      check(stamped, {
        "x-sig": sign(ts(-3600), Buffer.from("not-the-secret-123456")),
        "x-ts": ts(-3600),
      }),
    ).toMatchObject({ ok: false, reason: "bad_signature" });
  });

  it("refuses a missing, repeated or malformed timestamp", () => {
    const sig = sign(ts(0));
    expect(check(stamped, { "x-sig": sig })).toEqual({ ok: false, reason: "missing_timestamp" });
    expect(check(stamped, { "x-sig": sig, "x-ts": [ts(0), ts(0)] })).toEqual({
      ok: false,
      reason: "missing_timestamp",
    });
    for (const bad of ["-1", "1.5", "1e9", "abc", " 1", ""]) {
      expect(
        check(stamped, { "x-sig": signForTest(stamped, SECRET, RAW, bad), "x-ts": bad }),
        bad,
      ).toMatchObject({ ok: false });
    }
  });

  it("reads milliseconds when the scheme says so", () => {
    const ms: HmacScheme = {
      ...stamped,
      timestamp: { header: "x-ts", unit: "milliseconds", toleranceSeconds: 300 },
    };
    const t = String(NOW - 10_000);
    expect(check(ms, { "x-sig": signForTest(ms, SECRET, RAW, t), "x-ts": t })).toEqual({
      ok: true,
    });
    const old = String(NOW - 3_600_000);
    expect(check(ms, { "x-sig": signForTest(ms, SECRET, RAW, old), "x-ts": old })).toEqual({
      ok: false,
      reason: "stale",
    });
  });
});

describe("signForTest", () => {
  it("is plain HMAC (so a real adapter's own test can cross check it)", () => {
    const expected = createHmac("sha256", SECRET).update(RAW).digest("hex");
    expect(signForTest(body, SECRET, RAW)).toBe(expected);
  });
});

describe("custom scheme", () => {
  const custom = (verify: CustomScheme["verify"]): CustomScheme => ({ kind: "custom", verify });
  it("passes the raw body, headers, secrets and time, and maps its answer", () => {
    let seen: unknown;
    const ok = custom((input) => {
      seen = input;
      return "ok";
    });
    expect(verifyWebhook(ok, [SECRET], RAW, { a: "b" }, NOW)).toEqual({ ok: true });
    expect(seen).toMatchObject({ raw: RAW, headers: { a: "b" }, nowMs: NOW });
    expect(
      verifyWebhook(
        custom(() => "stale"),
        [SECRET],
        RAW,
        {},
        NOW,
      ),
    ).toEqual({ ok: false, reason: "stale" });
    expect(
      verifyWebhook(
        custom(() => "bad_signature"),
        [SECRET],
        RAW,
        {},
        NOW,
      ),
    ).toEqual({ ok: false, reason: "bad_signature" });
  });
  it("fails closed with no secret, and when the verifier throws", () => {
    expect(
      verifyWebhook(
        custom(() => "ok"),
        [],
        RAW,
        {},
        NOW,
      ),
    ).toEqual({ ok: false, reason: "no_secret" });
    expect(
      verifyWebhook(
        custom(() => {
          throw new Error("boom");
        }),
        [SECRET],
        RAW,
        {},
        NOW,
      ),
    ).toEqual({ ok: false, reason: "bad_signature" });
  });
});
