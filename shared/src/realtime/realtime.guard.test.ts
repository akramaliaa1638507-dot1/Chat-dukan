import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { flat } from "../flat-source.js";

// Text checks over the live signals of phase 20 (migration 18, the two adapters, the wiring). They fail when somebody lets a signal
// carry data, lets a client send, opens the channel to people without conversations.read, or moves Supabase into the shared package.
const root = new URL("../../../", import.meta.url);
const read = (rel: string) => readFileSync(new URL(rel, root), "utf8");
const migrationName = readdirSync(new URL("supabase/migrations/", root)).find((f) =>
  f.endsWith("_realtime_signals.sql"),
) as string;
const sql = read(`supabase/migrations/${migrationName}`);
const functionsPart = sql.slice(sql.indexOf("create function"), sql.indexOf("create trigger"));

describe("migration 18: the database side", () => {
  it("exists and comes after the conversations migration", () => {
    const all = readdirSync(new URL("supabase/migrations/", root))
      .filter((f) => f.endsWith(".sql"))
      .sort();
    expect(all).toContain(migrationName);
    expect(all.indexOf(migrationName)).toBeGreaterThan(
      all.findIndex((f) => f.endsWith("_customers_conversations.sql")),
    );
  });

  it("a signal holds exactly a kind and an id, on a private channel of the shop", () => {
    expect(sql).toContain("jsonb_build_object('kind', p_kind, 'id', p_id)");
    expect(sql).toContain("'shop:' || p_shop::text || ':inbox'");
    expect(sql).toMatch(
      /'changed',\s*\n\s*'shop:' \|\| p_shop::text \|\| ':inbox',\s*\n\s*true\s*\n/,
    );
  });

  it("the sending functions never read a name, phone, email or message text", () => {
    expect(functionsPart).not.toMatch(/new\.(text|display_name|phone_e164|email|payload)\b/);
    expect(functionsPart).not.toMatch(/jsonb_build_object\([^)]*(text|name|phone|email)/);
  });

  it("every function is security definer with an empty search path and is not callable by everybody", () => {
    const defs = sql.match(/create function [\s\S]*?\n\$\$;/g) ?? [];
    expect(defs.length).toBe(5);
    for (const d of defs) {
      expect(d, d.slice(0, 60)).toContain("security definer");
      expect(d, d.slice(0, 60)).toContain("set search_path = ''");
    }
    expect((sql.match(/revoke all on function .* from public;/g) ?? []).length).toBe(5);
    // only the listening check may be called by signed-in clients
    expect(sql).toContain(
      "grant execute on function private.can_listen_inbox(text) to authenticated;",
    );
    expect((sql.match(/grant execute/g) ?? []).length).toBe(1);
  });

  it("a failing live channel never blocks a message or an inbox change", () => {
    expect(sql).toMatch(/exception when others then\s*\n\s*-- [^\n]*\n\s*null;/);
  });

  it("listening needs a member with conversations.read, the topic is checked before the uuid cast, and no client can send", () => {
    expect(sql).toContain(
      "has_permission(substring(p_topic from 6 for 36)::uuid, 'conversations.read')",
    );
    expect(sql.indexOf("p_topic !~")).toBeLessThan(sql.indexOf("::uuid, 'conversations.read'"));
    expect(sql).toContain(
      "create policy inbox_signals_receive on realtime.messages for select to authenticated",
    );
    expect(sql).toContain(
      "extension = 'broadcast' and private.can_listen_inbox((select realtime.topic()))",
    );
    expect(sql).not.toMatch(/on realtime\.messages for (insert|all|update|delete)/);
    expect(sql).not.toMatch(/to anon|to public/);
  });

  it("signals come from messages, conversations and customers only", () => {
    expect(sql).toMatch(/create trigger messages_signal after insert on public\.messages/);
    expect(sql).toMatch(
      /create trigger conversations_signal after update on public\.conversations/,
    );
    expect(sql).toMatch(
      /create trigger conversations_signal_insert after insert on public\.conversations/,
    );
    expect(sql).toMatch(
      /create trigger customers_signal after insert or update of display_name, phone_e164, email, anonymized_at on public\.customers/,
    );
    expect((sql.match(/create trigger /g) ?? []).length).toBe(4);
  });
});

describe("the two adapters", () => {
  for (const file of ["frontend/lib/realtime.ts", "mobile/src/realtime.ts"]) {
    it(file, () => {
      const src = read(file);
      expect(src).toContain("private: true");
      expect(src).toContain("realtime.setAuth()");
      expect(src).toContain('.on("broadcast", { event: "changed" }');
      // A client only listens. Row-change streams (postgres_changes) would carry the data itself, which the API must serve.
      expect(src).not.toMatch(/postgres_changes|\.send\(|httpSend|presence/);
      expect(src).toContain('onStatus(status === "SUBSCRIBED" ? "live" : "down")');
    });
  }
});

describe("the wiring", () => {
  it("the shared package does not know Supabase (adapters keep that out)", () => {
    for (const f of [
      "realtime/adapter.ts",
      "realtime/batcher.ts",
      "realtime/live-status.ts",
      "hooks/realtime-context.ts",
      "hooks/use-inbox-realtime.ts",
    ]) {
      expect(read(`shared/src/${f}`), f).not.toMatch(/@supabase\/supabase-js/);
    }
  });

  it("web and mobile provide the adapter and start the hook only for people with conversations.read on a ready shop", () => {
    expect(read("frontend/app/providers.tsx")).toContain(
      "<RealtimeProvider adapter={supabaseRealtimeAdapter}>",
    );
    expect(read("mobile/app/_layout.tsx")).toContain(
      "<RealtimeProvider adapter={supabaseRealtimeAdapter}>",
    );
    for (const f of ["frontend/app/app-shell.tsx", "mobile/src/components/mobile-shell.tsx"]) {
      const src = read(f);
      expect(flat(src), f).toContain(
        flat(
          'useInboxRealtime(activeShop?.id ?? null, activeShop !== null && activeShop.status !== "onboarding" && activeShop.permissions.includes("conversations.read"))',
        ),
      );
    }
  });

  it("a signal only makes the lists ask the API again (no data is written into the cache from a signal)", () => {
    const hook = read("shared/src/hooks/use-inbox-realtime.ts");
    expect(hook).toContain("invalidateQueries");
    expect(hook).not.toMatch(/setQueryData|setQueriesData/);
  });

  it("polling stays as the safety net: slow while live, fast otherwise", () => {
    const hooks = read("shared/src/hooks/use-conversations.ts");
    expect((hooks.match(/inboxRefreshMs\(/g) ?? []).length).toBe(3);
    expect(hooks).not.toMatch(/refetchInterval: false,/);
  });

  it("the channel is closed and the status cleared when the hook stops", () => {
    const hook = read("shared/src/hooks/use-inbox-realtime.ts");
    expect(hook).toMatch(
      /return \(\) => \{\s*\n\s*stop\(\);\s*\n\s*batcher\.cancel\(\);\s*\n\s*setLive\(key, false\);/,
    );
  });
});
