import { describe, expect, it } from "vitest";
import { GoogleError } from "./client.js";
import { buildSheetValues, SHEET_MAX_ORDERS } from "./rows.js";
import { createSheetsSyncHandler } from "./sync.js";

const order = { orderNumber: 7, createdAt: new Date("2026-12-27T09:00:00Z"), status: "accepted", items: "=1+1 x2", totalMinor: 12550, currency: "PKR" };

describe("order sheet rows", () => {
  it("is always the same size, in shop time, with the total as a number", () => {
    const values = buildSheetValues([order], "Asia/Karachi");
    expect(values).toHaveLength(SHEET_MAX_ORDERS + 1);
    expect(values[1]).toEqual([7, "2026-12-27 14:00", "accepted", "=1+1 x2", 125.5, "PKR"]);
    expect(values[2]).toEqual(["", "", "", "", "", ""]);
  });
});

function run(accessToken: () => Promise<string>) {
  const sql: { text: string; args: unknown[] }[] = [];
  const q = {
    query: async (text: string, args: unknown[] = []) => {
      sql.push({ text, args });
      return { rows: text.includes("join public.shops") ? [{ sheet: "sheet-id-123456", timezone: "UTC" }] : [] };
    },
  };
  const handler = createSheetsSyncHandler({
    api: { accessToken, createSheet: async () => "unused", writeRows: async () => undefined },
    credentials: { get: async () => '{"refresh_token":"r"}' },
    app: { clientId: "c", clientSecret: "s" },
  });
  const done = handler({ shopId: "s1", event: { payload: { account_id: "a1" } }, inTx: (fn: (x: typeof q) => unknown) => fn(q) } as never);
  return { done, sql };
}

describe("order sheet sync", () => {
  it("records the update time after a write", async () => {
    const { done, sql } = run(async () => "t");
    await done;
    expect(sql.at(-1)?.text).toContain("last_sync_at = now()");
  });
  it("asks to reconnect when Google has dropped the token", async () => {
    const { done, sql } = run(async () => Promise.reject(new GoogleError("rejected")));
    await done;
    expect(sql.at(-1)?.args).toEqual(["a1", "reconnect_needed", true]);
  });
});
