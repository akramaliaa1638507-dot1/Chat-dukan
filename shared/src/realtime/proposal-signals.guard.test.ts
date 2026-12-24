import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 86 (old name 33C-3b-3): text checks over migration 38 (live signals for action proposals). They fail when somebody lets a signal carry
// data, lets a client send, or opens the channel to people without ai.use.
const root = new URL("../../../", import.meta.url);
const sql = readFileSync(
  new URL("supabase/migrations/20261203140000_ai_proposal_signals.sql", root),
  "utf8",
);
const code = sql.replace(/^\s*--.*$/gm, "");
const functionsPart = code.slice(code.indexOf("create function"), code.indexOf("create trigger"));

describe("migration 38: signals for action proposals", () => {
  it("a signal holds exactly a kind and an id, on a private channel of the shop", () => {
    expect(code).toContain("jsonb_build_object('kind', 'proposal', 'id', p_id)");
    expect(code).toMatch(
      /'changed',\s*\n\s*'shop:' \|\| p_shop::text \|\| ':proposals',\s*\n\s*true\s*\n/,
    );
  });
  it("the sending functions never read the tool key, the summary, the input or the reason", () => {
    expect(functionsPart).not.toMatch(/new\.(tool_key|summary|input|status_reason|decided_by)\b/);
    expect(functionsPart).not.toMatch(/jsonb_build_object\([^)]*(summary|input|tool|reason)/);
  });
  it("every function is security definer with an empty search path and not callable by everybody", () => {
    const defs = code.match(/create function [\s\S]*?\n\$\$;/g) ?? [];
    expect(defs).toHaveLength(3);
    for (const d of defs) {
      expect(d, d.slice(0, 60)).toContain("security definer");
      expect(d, d.slice(0, 60)).toContain("set search_path = ''");
    }
    expect((code.match(/revoke all on function .* from public;/g) ?? []).length).toBe(3);
    expect(code).toContain(
      "grant execute on function private.can_listen_proposals(text) to authenticated;",
    );
    expect((code.match(/grant execute/g) ?? []).length).toBe(1);
  });
  it("a failing live channel never blocks the business change", () => {
    expect(code).toMatch(/exception when others then\s*\n\s*null;/);
  });
  it("signals on insert and on a change of state only, after the row is written", () => {
    expect(code).toContain(
      "create trigger ai_action_proposals_signal_insert after insert on public.ai_action_proposals",
    );
    expect(code).toContain(
      "create trigger ai_action_proposals_signal_update after update on public.ai_action_proposals",
    );
    expect(code).toContain("when (old.status is distinct from new.status)");
  });
  it("only a member with ai.use of exactly that shop may listen, and nobody may send", () => {
    expect(code).toContain(
      "private.has_permission(substring(p_topic from 6 for 36)::uuid, 'ai.use')",
    );
    expect(code).toContain(
      "create policy proposal_signals_receive on realtime.messages for select to authenticated",
    );
    expect(code).not.toMatch(/for insert|for all|for update|for delete/);
    expect(code).toContain(
      "^shop:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:proposals$",
    );
  });
  it("does not touch the table, its rights or its policies", () => {
    expect(code).not.toMatch(
      /alter table|\bgrant (select|update|insert|delete)\b|create policy [a-z_]+ on public\./i,
    );
  });
});
