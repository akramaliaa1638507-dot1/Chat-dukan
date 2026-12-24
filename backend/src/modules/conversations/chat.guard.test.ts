import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Text checks only (no database). They fail when somebody weakens the rules of phase 19. Behavior: the fake based tests next to
// this file, and supabase/tests/customers.sql against a real database.
const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
const migration = read(
  "../../../../supabase/migrations/20261113120000_customers_conversations.sql",
);
const files = {
  customersRepo: read("../customers/repo.ts"),
  conversationsRepo: read("./repo.ts"),
  customersService: read("../customers/service.ts"),
  conversationsService: read("./service.ts"),
  inbound: read("./inbound.ts"),
  customersRoute: read("../../routes/customers.ts"),
  conversationsRoute: read("../../routes/conversations.ts"),
};
const SIX = [
  "customers",
  "customer_addresses",
  "channel_identities",
  "conversations",
  "message_media",
  "messages",
];

describe("migration 17", () => {
  it("every table has row level security on and one shop scoped policy, and nothing is granted to the browser roles", () => {
    for (const t of SIX) {
      expect(migration, t).toContain(`alter table public.${t} enable row level security;`);
      expect(migration, t).toMatch(
        new RegExp(
          `create policy ${t}_backend_all on public\\.${t} for all to app_api, app_worker\\s+using \\(shop_id = private\\.current_shop_id\\(\\)\\) with check \\(shop_id = private\\.current_shop_id\\(\\)\\)`,
        ),
      );
    }
    expect(migration).not.toMatch(/^grant[^;]*\bto\b[^;]*\b(anon|authenticated)\b/im);
  });

  it("every link between the tables is a composite (shop_id, id) key: nothing can point into another shop", () => {
    const refs = [...migration.matchAll(/references public\.(\w+) \(([^)]*)\)/g)].filter(
      (m) => !["shops", "languages", "countries"].includes(m[1] ?? ""),
    );
    expect(refs.length).toBeGreaterThanOrEqual(10);
    for (const m of refs) expect(m[2], m[0]).toBe("shop_id, id");
  });

  it("a message is written once: only delivery columns can be updated, and a trigger keeps delivery moving forward", () => {
    expect(migration).toContain(
      "grant update (delivery_status, delivered_at, read_at, failed_reason) on public.messages",
    );
    expect(migration).not.toMatch(/grant update on public\.messages/);
    expect(migration).toContain("a message cannot be edited");
    expect(migration).toContain("delivery can only move forward");
  });

  it("customers are never deleted and an anonymized customer cannot be changed", () => {
    expect(migration).toMatch(/grant select, insert on public\.customers/);
    expect(migration).not.toMatch(/grant[^;]*\bdelete\b[^;]*on public\.customers\b/i);
    expect(migration).toContain("customers_anonymized_blank");
    expect(migration).toContain("an anonymized customer cannot be changed");
  });

  it("the file behind a media row is not deletable by the API or the worker: no delete grant, a marker instead", () => {
    expect(migration).not.toMatch(/grant[^;]*\bdelete\b[^;]*message_media/i);
    expect(migration).toContain("file_state in ('stored', 'pending_delete')");
    expect(migration).toContain("storage_path like shop_id::text || '/%'");
  });

  it("one thread per identity, one identity per channel and person, one phone per customer, no repeated message", () => {
    expect(migration).toContain(
      "conversations_one_per_identity unique (shop_id, channel_identity_id)",
    );
    expect(migration).toContain(
      "channel_identities_key unique (shop_id, channel_key, external_id)",
    );
    expect(migration).toContain(
      "create unique index customers_phone_key on public.customers (shop_id, phone_e164) where phone_e164 is not null",
    );
    expect(migration).toContain("create unique index messages_external_key");
    expect(migration).toContain("create unique index messages_client_key");
  });

  it("the inbox order, the unread count and the re-opening happen in the insert itself (trigger)", () => {
    expect(migration).toContain(
      "create trigger messages_after_insert after insert on public.messages",
    );
    expect(migration).toMatch(/unread_count = case when new\.direction = 'in'/);
  });

  it("the webhook link is a definer function that acts only on the shop of the transaction and is granted to the worker alone", () => {
    expect(migration).toMatch(
      /function private\.link_webhook_event_customer[^$]*security definer\s+set search_path = ''/,
    );
    expect(migration).toContain("e.shop_id = v_shop");
    expect(migration).toContain(
      "grant execute on function private.link_webhook_event_customer(uuid, uuid) to app_worker;",
    );
    expect(migration).toContain(
      "revoke all on function private.link_webhook_event_customer(uuid, uuid) from public;",
    );
  });

  it("closes the foreign keys earlier phases left open", () => {
    for (const t of ["public.consent_records", "public.data_requests", "private.webhook_events"])
      expect(migration).toContain(`alter table ${t} add constraint`);
  });

  it("holds no AI table and no storage bucket (they belong to later phases)", () => {
    expect(migration).not.toMatch(/references public\.(ai_|orders)/);
    expect(migration).not.toMatch(/storage\.buckets|insert into storage/);
  });
});

describe("the repos", () => {
  const literals = (src: string) =>
    [...src.matchAll(/(["`])((?:\\.|(?!\1)[^\\])*)\1/gs)].map((m) => m[2] ?? "");
  const sql = (src: string) =>
    literals(src).filter((s) => /\b(from|into|update|join)\s+public\./i.test(s));

  it("every fixed statement names the shop; the two built WHERE clauses start from shop_id", () => {
    for (const [name, src] of [
      ["customers", files.customersRepo],
      ["conversations", files.conversationsRepo],
    ] as const) {
      const stmts = sql(src);
      expect(stmts.length, name).toBeGreaterThan(5);
      for (const s of stmts) if (!s.includes("${")) expect(s, s).toMatch(/shop_id/);
    }
    expect(files.customersRepo).toContain('let where = "shop_id = $1"');
    expect(files.conversationsRepo).toContain('const where = ["c.shop_id = $1"]');
  });

  it("values always travel as parameters: no statement is built from a variable that came from outside", () => {
    for (const src of [files.customersRepo, files.conversationsRepo]) {
      for (const s of sql(src)) {
        for (const m of s.matchAll(/\$\{([^}]*)\}/g)) {
          expect(m[1], s).toMatch(
            /^(CUSTOMER_COLS|ADDRESS_COLS|CONVERSATION_SELECT|MESSAGE_SELECT|where|clause|set\.sql|sets\.join\(", "\)|cursor|n|c|col|startAt \+ i|values\.length( - 1)?)$/,
          );
        }
      }
    }
  });

  it("nothing in the repos writes the inbox order or the unread count on a message insert (the trigger does)", () => {
    expect(files.conversationsRepo).not.toMatch(/insert into public\.messages[^`]*last_message_at/);
  });
});

describe("the services and routes", () => {
  it("the audit rows carry ids and field names, never a name, number, e-mail or message text", () => {
    for (const src of [files.customersService, files.conversationsService]) {
      for (const m of src.matchAll(/writeAudit\(q, \{([\s\S]*?)\}\);/g)) {
        expect(m[1], m[0]).not.toMatch(
          /body\.(text|display_name|phone|email|line1|city)\b|\.text\b|phone_e164|email:|display_name:/,
        );
      }
    }
  });

  it("inbound makes no outside call and enqueues nothing (no AI handler exists before phase 33A)", () => {
    expect(files.inbound).not.toMatch(/fetch\(|https?:\/\/|enqueue|agent-run|node:http/);
    // Phase 22C: the reply service enqueues only the send event of the channel (WhatsApp or Telegram), and still makes no outside call itself.
    expect(files.conversationsService).not.toMatch(/fetch\(/);
    expect(files.conversationsService.match(/enqueue\(/g)).toHaveLength(2);
    expect(files.conversationsService).toContain("eventType: WHATSAPP_SEND_EVENT");
    expect(files.conversationsService).toContain("eventType: TELEGRAM_SEND_EVENT");
  });

  it("the shop id is never read from the body, the query or the URL of a customer or conversation route", () => {
    for (const src of [files.customersRoute, files.conversationsRoute]) {
      expect(src).not.toMatch(/req\.(body|query)\.shop|shop_id/);
      expect(src).not.toMatch(/req\.params\["?shopId"?\]|req\.params\.shopId/);
      expect(src).toContain("getShop(req)");
    }
  });

  it("there is no route that deletes a customer or a message: erasure goes through the privacy routes", () => {
    expect(files.customersRoute).not.toMatch(/router\.delete\("\/:customerId"/);
    expect(files.conversationsRoute).not.toMatch(/router\.delete/);
  });

  it("every request schema of phase 19 is strict", () => {
    const shared =
      read("../../../../shared/src/schemas/customers.ts") +
      read("../../../../shared/src/schemas/conversations.ts");
    const blocks = shared
      .split(/\nexport /)
      .filter((b) => /^const \w+(Request|Query)Schema = /.test(b));
    expect(blocks.length).toBeGreaterThanOrEqual(9);
    for (const b of blocks) expect(b.split("\n")[0], b).toBeDefined();
    for (const b of blocks) expect(b, b.slice(0, 60)).toContain(".strict()");
  });
});
