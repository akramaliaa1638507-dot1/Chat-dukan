import { describe, expect, it } from "vitest";
import { createErrorReporter, parseDsn, stackFrames } from "./error-reporter.js";

const DSN = "https://abc123@o1.ingest.sentry.io/42";

function build(fail = false) {
  const sent: { url: string; body: string }[] = [];
  const reporter = createErrorReporter({
    dsn: DSN,
    environment: "test",
    release: "1",
    now: () => 1_000_000,
    fetchImpl: ((url: string, init: { body: string }) => {
      if (fail) return Promise.reject(new Error("down"));
      sent.push({ url, body: init.body });
      return Promise.resolve({ ok: true, status: 200 });
    }) as unknown as typeof fetch,
  });
  if (!reporter) throw new Error("no reporter");
  return { reporter, sent };
}

describe("error reporter", () => {
  it("reads a DSN and refuses a wrong one", () => {
    expect(parseDsn(DSN)).toEqual({ url: "https://o1.ingest.sentry.io/api/42/envelope/", key: "abc123" });
    expect(parseDsn("http://abc@host/1")).toEqual(null);
    expect(parseDsn("nonsense")).toEqual(null);
  });
  it("never sends the message, even one that looks like a stack line", async () => {
    const t = build();
    await t.reporter.capture(new TypeError("call +92 300 1234567\n    at secretName (x.js:1:1)"), { source: "api" });
    expect(t.sent[0]?.body).toContain("TypeError");
    expect(t.sent[0]?.body).not.toContain("1234567");
    expect(t.sent[0]?.body).not.toContain("secretName");
  });
  it("sends no frames when the message is not in the stack", () => {
    const e = new Error("first");
    void e.stack; // formatted now, as a log line would do
    e.message = "changed";
    expect(stackFrames(e)).toEqual([]);
  });
  it("sends at most 30 a minute and never throws", async () => {
    const t = build();
    for (let i = 0; i < 40; i += 1) await t.reporter.capture(new Error("x"), { source: "api" });
    expect(t.sent.length).toEqual(30);
    await build(true).reporter.capture(new Error("x"), { source: "api" });
  });
});
