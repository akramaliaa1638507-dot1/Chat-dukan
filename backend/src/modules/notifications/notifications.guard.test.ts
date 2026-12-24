import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** Plain text checks over the files of phase 23-1. They fail when somebody weakens the rules without saying so. */
const src = new URL("../../", import.meta.url);
const read = (rel: string): string => readFileSync(new URL(rel, src), "utf8");
const migration = readFileSync(
  new URL("../../supabase/migrations/20261120130000_notifications.sql", src),
  "utf8",
);

describe("notifications (phase 23-1) guards", () => {
  it("the table holds ids and a kind, never a customer's words, name or phone", () => {
    const table = migration.slice(
      migration.indexOf("create table public.notifications"),
      migration.indexOf("alter table public.notifications enable"),
    );
    expect(table).not.toMatch(
      /\b(text|body|name|phone|email|message_text|content)\b\s+(text|jsonb)/i,
    );
    expect(table).toMatch(/dedupe_key/);
  });

  it("is append only for the backend roles and open to no client role", () => {
    expect(migration).toMatch(/grant select on public\.notifications to app_api;/);
    expect(migration).toMatch(/grant select, insert on public\.notifications to app_worker;/);
    expect(migration).not.toMatch(/grant [^;]*(update|delete)[^;]* on public\.notifications /);
    expect(migration).not.toMatch(/to (anon|authenticated|public)\b[^;]*;\s*$/m);
  });

  it("every table has row level security on", () => {
    for (const t of ["notifications", "notification_read_marks", "notification_preferences"]) {
      expect(migration).toContain(`alter table public.${t} enable row level security;`);
    }
  });

  it("the member is never read from the request", () => {
    const route = read("routes/notifications.ts");
    expect(route).not.toMatch(
      /req\.params\[["']member|req\.body\.member|membership_id|membershipId/,
    );
  });

  it("the inbound file still enqueues nothing itself: the hook does it", () => {
    expect(read("modules/conversations/inbound.ts")).not.toMatch(/enqueue/);
    expect(read("modules/notifications/handler.ts")).toMatch(/outbox\.enqueue\(/);
  });

  it("both services that store customer messages pass the hook, and the worker registers the handler", () => {
    expect(read("server.ts")).toContain("afterStore: composeAfterStore(notifyOnStoredMessage(");
    expect(read("worker.ts")).toContain("afterStore: composeAfterStore(notifyOnStoredMessage(");
    expect(read("worker.ts")).toContain("eventType: NOTIFY_MESSAGE_EVENT");
  });

  it("the handler reads no message text and calls no outside service", () => {
    const h = read("modules/notifications/handler.ts") + read("modules/notifications/repo.ts");
    expect(h).not.toMatch(/fetch\(|https?:\/\/|messages\b.*\btext\b|select[^"`]*(?<!:)\btext\b/i);
  });

  it("phase 23-3: the outside words name no customer, the keys stay in the worker, and nothing is logged with an address or a token", () => {
    const deliver = read("modules/notifications/deliver.ts");
    expect(deliver).not.toMatch(/message_text|display_name|phone_number/i);
    expect(deliver).not.toMatch(/logger\.[a-z]+\([^)]*(email|\.to\b|token)/i);
    expect(read("worker.ts")).toContain("eventType: DELIVER_NOTIFICATION_EVENT");
    expect(read("server.ts")).not.toMatch(
      /SENDGRID|EXPO_ACCESS|createSendGridSender|createExpoSender/,
    );
    const providers = read("modules/notifications/providers.ts");
    expect(providers).not.toMatch(/console\.|logger/);
    const env = readFileSync(new URL("../.env.example", src), "utf8");
    for (const key of ["SENDGRID_API_KEY=", "EMAIL_FROM=", "EXPO_ACCESS_TOKEN="])
      expect(env).toContain(key);
  });

  it("phase 23-3 database: the worker cannot add, move or delete a token or a delivery, and the recipients function answers the worker only", () => {
    const m = readFileSync(
      new URL("../../supabase/migrations/20261120140000_notification_delivery.sql", src),
      "utf8",
    );
    expect(m).toContain(
      "grant update (disabled_at) on public.notification_endpoints to app_worker;",
    );
    expect(m).toContain("grant select, insert on public.notification_deliveries to app_worker;");
    expect(m).not.toMatch(/grant [^;]*(update|delete)[^;]* on public\.notification_deliveries /);
    expect(m).toContain(
      "grant execute on function private.notification_recipients(uuid) to app_worker;",
    );
    expect(m).not.toMatch(
      /grant execute on function private\.notification_recipients\(uuid\) to [^;]*app_api/,
    );
    expect(m).toMatch(/p_shop_id = private\.current_shop_id\(\)/);
  });
});
