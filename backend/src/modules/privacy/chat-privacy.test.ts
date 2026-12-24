import { describe, expect, it } from "vitest";
import type { Queryable } from "../../db/pool.js";
import { chatMediaTarget, chatMessagesTarget } from "./chat-retention.js";
import { conversationsHandler } from "./conversations-handler.js";
import { customersHandler } from "./customers-handler.js";
import { pgCustomerDirectory } from "./directory.js";
import { mediaHandler } from "./media-handler.js";
import { privacyHandlers } from "./index.js";
import { DATA_MAP } from "./data-map.js";

const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CUSTOMER = "00000000-0000-4000-8000-0000000000c1";
const NOW = new Date("2026-11-13T10:00:00.000Z");

/** Records every statement. These handlers are SQL, so the SQL itself is what is checked here (behavior: supabase/tests/customers.sql). */
function recorder(rowCount = 3): { q: Queryable; sql: string[]; params: unknown[][] } {
  const sql: string[] = [];
  const params: unknown[][] = [];
  const q: Queryable = {
    query: (text: string, values?: unknown[]) => {
      sql.push(text);
      params.push(values ?? []);
      return Promise.resolve({ rows: [], rowCount } as never);
    },
  };
  return { q, sql, params };
}

describe("registry", () => {
  it("media, then conversations, then customers: the media is found through the messages that are deleted next", () => {
    const ids = privacyHandlers.list().map((h) => h.id);
    expect(ids.indexOf("message_media")).toBeLessThan(ids.indexOf("conversations"));
    expect(ids.indexOf("conversations")).toBeLessThan(ids.indexOf("customers"));
  });

  it("every table of phase 19 is covered by exactly the handler the data map names", () => {
    for (const h of [customersHandler, conversationsHandler, mediaHandler]) {
      for (const t of h.tables)
        expect(DATA_MAP.find((e) => e.table === t)?.handlerId, t).toBe(h.id);
    }
  });
});

describe("every statement is scoped to the shop and the customer", () => {
  for (const [name, handler] of [
    ["customers", customersHandler],
    ["conversations", conversationsHandler],
    ["message_media", mediaHandler],
  ] as const) {
    it(`${name}: export and erase`, async () => {
      const ex = recorder();
      await handler.export(ex.q, { shopId: SHOP, customerId: CUSTOMER, now: NOW });
      const er = recorder();
      await handler.erase?.(er.q, { shopId: SHOP, customerId: CUSTOMER, now: NOW });
      for (const [i, text] of [...ex.sql, ...er.sql].entries()) {
        expect(text, `statement ${i}`).toMatch(/shop_id = \$1/);
        expect(text, `statement ${i}`).not.toMatch(/;\s*\S/);
      }
      for (const p of [...ex.params, ...er.params]) {
        expect(p[0]).toBe(SHOP);
      }
    });
  }
});

describe("erase", () => {
  it("customers: deletes addresses and identities, anonymizes the row, never deletes it", async () => {
    const { q, sql } = recorder();
    const res = await customersHandler.erase!(q, { shopId: SHOP, customerId: CUSTOMER, now: NOW });
    expect(sql[0]).toMatch(/^delete from public\.customer_addresses/);
    expect(sql[1]).toMatch(/^delete from public\.channel_identities/);
    expect(sql[2]).toMatch(
      /update public\.customers\s+set display_name = null, phone_e164 = null, email = null, anonymized_at/,
    );
    expect(sql.some((s) => /delete from public\.customers/.test(s))).toBe(false);
    expect(res).toEqual({ addresses_deleted: 3, identities_deleted: 3, customers_anonymized: 3 });
  });

  it("conversations: messages first, then the conversations", async () => {
    const { q, sql } = recorder();
    const res = await conversationsHandler.erase!(q, {
      shopId: SHOP,
      customerId: CUSTOMER,
      now: NOW,
    });
    expect(sql[0]).toMatch(/^delete from public\.messages/);
    expect(sql[1]).toMatch(/^delete from public\.conversations/);
    expect(res).toEqual({ messages_deleted: 3, conversations_deleted: 3 });
  });

  it("media: blanks the transcript and marks the file, never deletes a row (a transaction cannot delete a file)", async () => {
    const { q, sql } = recorder();
    const res = await mediaHandler.erase!(q, { shopId: SHOP, customerId: CUSTOMER, now: NOW });
    expect(sql).toHaveLength(1);
    expect(sql[0]).toMatch(/set transcript = null,\s+file_state = 'pending_delete'/);
    expect(sql[0]).toMatch(/analysis = null/);
    expect(sql[0]).toMatch(/analysis is not null/);
    expect(sql[0]).not.toMatch(/delete from/);
    expect(res).toEqual({ media_marked_for_file_deletion: 3 });
  });
});

describe("export caps", () => {
  it("the conversation export asks for one row more than its cap so it can say it was cut", async () => {
    const { q, sql } = recorder();
    const res = (await conversationsHandler.export(q, {
      shopId: SHOP,
      customerId: CUSTOMER,
      now: NOW,
    })) as { messages_cut_at: number | null };
    expect(sql.some((s) => /limit 5001/.test(s))).toBe(true);
    expect(res.messages_cut_at).toBeNull();
  });
});

describe("directory", () => {
  it("looks the customer up in this shop only", async () => {
    const { q, sql, params } = recorder();
    await pgCustomerDirectory.exists(q, SHOP, CUSTOMER);
    expect(sql[0]).toMatch(/where shop_id = \$1 and id = \$2/);
    expect(params[0]).toEqual([SHOP, CUSTOMER]);
  });

  it("is false when nothing is found (rows empty)", async () => {
    expect(await pgCustomerDirectory.exists(recorder().q, SHOP, CUSTOMER)).toBe(false);
  });
});

describe("retention targets", () => {
  it("follow the merchant's chat and media settings", () => {
    expect(chatMessagesTarget.rule).toEqual({ setting: "retention_chat_days" });
    expect(chatMediaTarget.rule).toEqual({ setting: "retention_media_days" });
  });

  it("messages: delete in batches older than the cutoff, then conversations that are old AND empty", async () => {
    const { q, sql, params } = recorder(0);
    const cutoff = new Date("2026-08-01T00:00:00.000Z");
    expect(await chatMessagesTarget.run(q, { shopId: SHOP, cutoff, now: NOW })).toBe(0);
    expect(sql[0]).toMatch(
      /delete from public\.messages where id in \(\s*select id from public\.messages where shop_id = \$1 and created_at < \$2/,
    );
    expect(sql[1]).toMatch(/delete from public\.conversations/);
    expect(sql[1]).toMatch(/not exists \(select 1 from public\.messages/);
    expect(params[0]).toEqual([SHOP, cutoff]);
  });

  it("a full batch runs again, at most 20 times", async () => {
    const { q, sql } = recorder(5000);
    await chatMessagesTarget.run(q, { shopId: SHOP, cutoff: NOW, now: NOW });
    expect(sql.filter((s) => s.includes("delete from public.messages"))).toHaveLength(20);
  });

  it("media: marks the row, never deletes it", async () => {
    const { q, sql } = recorder(0);
    await chatMediaTarget.run(q, { shopId: SHOP, cutoff: NOW, now: NOW });
    expect(sql[0]).toMatch(/set transcript = null, file_state = 'pending_delete'/);
    expect(sql[0]).toMatch(/analysis = null/);
    expect(sql[0]).toMatch(/file_state = 'stored'/);
    expect(sql[0]).not.toMatch(/delete from/);
  });
});
