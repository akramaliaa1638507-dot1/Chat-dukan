import { describe, expect, it } from "vitest";
import { buildClientError, clientErrorSchema, clientFrames, createClientErrorReporting, screenLabel } from "./client-errors.js";

const chrome = "TypeError: phone 03001234567\n    at save (https://app.test/_next/static/chunks/page-1.js?v=2:10:5)\n    at https://app.test/main.js:1:2";

describe("client errors", () => {
  it("reads Chrome, Safari and Hermes stacks without the message", () => {
    expect(clientFrames("TypeError", "phone 03001234567", chrome)).toEqual([
      { function: "?", filename: "main.js", lineno: 1, colno: 2 },
      { function: "save", filename: "page-1.js", lineno: 10, colno: 5 },
    ]);
    expect(clientFrames("TypeError", "secret", "save@https://app.test/a.js:3:4")).toEqual([{ function: "save", filename: "a.js", lineno: 3, colno: 4 }]);
    expect(clientFrames("Error", "x1", "Error: x1\n    at run (address at index.android.bundle:1:200)")).toEqual([{ function: "run", filename: "index.android.bundle", lineno: 1, colno: 200 }]);
    expect(clientFrames("Error", "changed", chrome)).toEqual([]);
  });
  it("builds a report that passes the schema and holds no number", () => {
    const err = new TypeError("phone 03001234567");
    const report = buildClientError(err, "web", "/dashboard/orders/123?q=ali");
    expect(clientErrorSchema.parse(report).screen).toEqual("/dashboard/orders/:x");
    expect(JSON.stringify(report)).not.toContain("03001234567");
    expect(screenLabel("/c/ali-store")).toEqual("/c/:x");
  });
  it("sends the same crash once and nothing while signed out", () => {
    const sent: unknown[] = [];
    const r = createClientErrorReporting();
    const err = new Error("x");
    r.report(err);
    r.connect((x) => Promise.resolve(sent.push(x)), "web");
    r.report(err);
    r.report(err);
    expect(sent.length).toEqual(1);
  });
});
