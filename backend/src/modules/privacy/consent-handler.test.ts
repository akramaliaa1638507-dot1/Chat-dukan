import { describe, expect, it } from "vitest";
import type { Queryable } from "../../db/pool.js";
import { consentHandler } from "./consent-handler.js";

describe("consentHandler.export", () => {
  it("asks only for this shop and this customer, and returns dates as text", async () => {
    const calls: { text: string; values: unknown[] }[] = [];
    const q: Queryable = {
      query: (text, values) => {
        calls.push({ text, values: values ?? [] });
        return Promise.resolve({
          rows: [
            {
              purpose: "marketing",
              granted: true,
              channel: null,
              text_version: "v1",
              source: "merchant_recorded",
              created_at: new Date("2026-11-03T10:00:00Z"),
            },
          ] as never[],
          rowCount: 1,
        });
      },
    };
    const out = await consentHandler.export(q, { shopId: "s", customerId: "c", now: new Date() });
    expect(calls[0]!.values).toEqual(["s", "c"]);
    expect(calls[0]!.text).toContain("shop_id = $1");
    expect(calls[0]!.text).toContain("customer_id = $2");
    expect(out).toEqual([
      {
        purpose: "marketing",
        granted: true,
        channel: null,
        text_version: "v1",
        source: "merchant_recorded",
        created_at: "2026-11-03T10:00:00.000Z",
      },
    ]);
  });
});
