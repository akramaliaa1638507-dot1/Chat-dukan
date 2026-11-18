import { describe, expect, it } from "vitest";
import type { Queryable } from "../../db/pool.js";
import { RequestInProgressError, pgPrivacyRepo } from "./repo.js";

const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const CUSTOMER = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const REQ = "11111111-1111-4111-8111-111111111111";

function script(reply: () => { rows: Record<string, unknown>[] } | Error) {
  const calls: { text: string; values: unknown[] }[] = [];
  const q: Queryable = {
    query: (text, values) => {
      calls.push({ text, values: values ?? [] });
      const r = reply();
      return r instanceof Error
        ? Promise.reject(r)
        : Promise.resolve({ rows: r.rows as never[], rowCount: r.rows.length });
    },
  };
  return { q, calls };
}

const requestRow = {
  id: REQ,
  type: "export",
  customer_id: CUSTOMER,
  status: "requested",
  requested_by: USER,
  requested_at: new Date("2026-11-03T10:00:00Z"),
  started_at: null,
  completed_at: null,
  failure_code: null,
  result: {},
};

describe("pgPrivacyRepo (parameters and mapping, not the SQL itself)", () => {
  it("settings: reads null when no row, saves with the user", async () => {
    const none = script(() => ({ rows: [] }));
    expect(await pgPrivacyRepo.getSettings(none.q, SHOP)).toBeNull();
    const up = script(() => ({ rows: [] }));
    await pgPrivacyRepo.upsertSettings(up.q, SHOP, USER, {
      retention_chat_days: 90,
      retention_media_days: 30,
      ai_memory_days: 180,
    });
    expect(up.calls[0]!.values).toEqual([SHOP, 90, 30, 180, USER]);
    expect(up.calls[0]!.text).toContain("on conflict (shop_id) do update");
  });

  it("insertRequest: maps dates, and maps a unique violation to RequestInProgressError", async () => {
    const ok = script(() => ({ rows: [requestRow] }));
    const r = await pgPrivacyRepo.insertRequest(ok.q, {
      shopId: SHOP,
      type: "export",
      customerId: CUSTOMER,
      requestedBy: USER,
    });
    expect(r.requested_at).toBe("2026-11-03T10:00:00.000Z");
    expect(ok.calls[0]!.values).toEqual([SHOP, "export", CUSTOMER, USER]);
    const dup = script(() => Object.assign(new Error("duplicate"), { code: "23505" }));
    await expect(
      pgPrivacyRepo.insertRequest(dup.q, {
        shopId: SHOP,
        type: "export",
        customerId: CUSTOMER,
        requestedBy: USER,
      }),
    ).rejects.toBeInstanceOf(RequestInProgressError);
    const other = script(() => Object.assign(new Error("boom"), { code: "XX000" }));
    await expect(
      pgPrivacyRepo.insertRequest(other.q, {
        shopId: SHOP,
        type: "export",
        customerId: CUSTOMER,
        requestedBy: USER,
      }),
    ).rejects.toThrow("boom");
  });

  it("setRequestStatus: always filters by shop, sends result as JSON, fails when nothing matches", async () => {
    const ok = script(() => ({ rows: [{ ...requestRow, status: "completed" }] }));
    await pgPrivacyRepo.setRequestStatus(ok.q, SHOP, REQ, "completed", {
      result: { consent: { bytes: 2 } },
    });
    expect(ok.calls[0]!.text).toContain("where id = $1 and shop_id = $2");
    expect(ok.calls[0]!.values).toEqual([REQ, SHOP, "completed", null, '{"consent":{"bytes":2}}']);
    const none = script(() => ({ rows: [] }));
    await expect(pgPrivacyRepo.setRequestStatus(none.q, SHOP, REQ, "processing")).rejects.toThrow(
      "not found",
    );
  });

  it("getRequest and listRequests are scoped to the shop", async () => {
    const g = script(() => ({ rows: [] }));
    expect(await pgPrivacyRepo.getRequest(g.q, SHOP, REQ)).toBeNull();
    expect(g.calls[0]!.text).toContain("shop_id = $2");
    const l = script(() => ({ rows: [requestRow] }));
    expect((await pgPrivacyRepo.listRequests(l.q, SHOP, { limit: 5, before: null })).length).toBe(
      1,
    );
    expect(l.calls[0]!.text).toContain("shop_id = $1");
    expect(l.calls[0]!.values).toEqual([SHOP, null, 5]);
  });

  it("consents: scoped to the shop, optional customer filter, id cursor", async () => {
    const l = script(() => ({ rows: [] }));
    await pgPrivacyRepo.listConsents(l.q, SHOP, { customerId: CUSTOMER, limit: 3, before: "10" });
    expect(l.calls[0]!.values).toEqual([SHOP, CUSTOMER, "10", 3]);
    expect(l.calls[0]!.text).toContain("shop_id = $1");
    const i = script(() => ({
      rows: [
        {
          id: "7",
          subject_type: "customer",
          customer_id: CUSTOMER,
          user_id: null,
          purpose: "terms",
          granted: true,
          channel: null,
          text_version: "v1",
          source: "merchant_recorded",
          created_at: new Date("2026-11-03T10:00:00Z"),
        },
      ],
    }));
    const e = await pgPrivacyRepo.insertConsent(i.q, {
      shopId: SHOP,
      customerId: CUSTOMER,
      purpose: "terms",
      granted: true,
      channel: null,
      textVersion: "v1",
      recordedBy: USER,
    });
    expect(e.id).toBe("7");
    expect(i.calls[0]!.values).toEqual([SHOP, CUSTOMER, "terms", true, null, "v1", USER]);
  });
});
