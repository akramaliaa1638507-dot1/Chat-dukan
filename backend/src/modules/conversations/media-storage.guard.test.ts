import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Text checks only (no database): they fail when somebody weakens the rules of phase 22F-1. The behaviour is in
// supabase/tests/media_storage.sql, against a real database.
const sql = readFileSync(
  new URL("../../../../supabase/migrations/20261120120000_media_storage.sql", import.meta.url),
  "utf8",
);
const code = sql.replace(/^--.*$/gm, "");

describe("migration 23 (media storage)", () => {
  it("the bucket is private and has no policy for the browser roles", () => {
    expect(code).toContain("values ('customer-media', 'customer-media', false)");
    expect(code).not.toMatch(/create policy[^;]*storage\.objects/i);
    expect(code).not.toMatch(/^grant[^;]*\bto\b[^;]*\b(anon|authenticated)\b/im);
  });

  it("a message may get its media_id once, from empty to a value, on an incoming message, and only the worker may write the column", () => {
    expect(code).toContain(
      "old.media_id is null and new.media_id is not null and old.direction = 'in'",
    );
    expect(code).toContain("grant update (media_id) on public.messages to app_worker;");
    expect(code).not.toMatch(/grant update \(media_id\)[^;]*app_api/);
  });

  it("the states only move forward, `deleted` is written by the system alone, and a row is deleted only after its file is gone", () => {
    expect(code).toContain("check (file_state in ('stored', 'pending_delete', 'deleted'))");
    expect(code).toContain("private.current_actor_type() <> 'system'");
    expect(code).toContain("a media row is deleted only after its file is gone");
    expect(code).toContain("grant delete on public.message_media to app_worker;");
    expect(code).not.toMatch(/grant delete on public\.message_media to[^;]*app_api/);
  });

  it("the list of shops with files to delete is a definer function for the worker alone, returning shop ids only", () => {
    expect(code).toMatch(
      /create function private\.list_shops_with_pending_media\(p_after uuid, p_limit integer\) returns table \(shop_id uuid\)\s+language sql stable security definer\s+set search_path = ''/,
    );
    expect(code).toContain(
      "revoke all on function private.list_shops_with_pending_media(uuid, integer) from public;",
    );
    expect(code).toContain(
      "grant execute on function private.list_shops_with_pending_media(uuid, integer) to app_worker;",
    );
  });

  it("the SQL check is part of the run", () => {
    const runAll = readFileSync(
      new URL("../../../../supabase/tests/run-all.sh", import.meta.url),
      "utf8",
    );
    expect(runAll).toContain("media_storage.sql");
  });
});
