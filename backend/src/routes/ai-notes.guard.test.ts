import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 136: text checks over the assistant notes route, service, storage and screens. They fail when the route loses `conversations.read` or its rate limit, reads the shop or the person from
// the request, writes anything, reaches the database directly, or when a screen shows a note as markup.
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const read = (p: string): string => readFileSync(new URL(p, import.meta.url), "utf8");
const route = strip(read("./ai-notes.ts"));
const service = strip(read("../modules/ai/notes/service.ts"));
const repo = strip(read("../modules/ai/notes/repo.ts"));
const contract = strip(read("../../../shared/src/ai-notes/api.ts"));
const app = strip(read("../app.ts"));
const server = strip(read("../server.ts"));
const web = strip(read("../../../frontend/app/conversations-panel.tsx"));
const phone = strip(read("../../../mobile/src/components/conversations-panel.tsx"));
const count = (s: string, re: RegExp): number => (s.match(re) ?? []).length;

describe("assistant notes route", () => {
  it("one read route that needs conversations.read and the shop rate limit; no route writes", () => {
    expect(count(route, /router\.(get|post|put|patch|delete)\(/g)).toBe(1);
    expect(count(route, /router\.get\(/g)).toBe(1);
    expect(route).toContain('requireShop(identity, "conversations.read"), limits.shop,');
  });
  it("the person is the verified token, the shop is the membership, and only the query names the conversation", () => {
    expect(route).not.toMatch(/req\.params\["shop|req\.body|req\.query\.(shop|agent|user)/);
    expect(route).toContain("getShop(req).id");
    expect(route).toContain("getAuth(req).userId");
    expect(count(route, /req\.query/g)).toBe(1);
  });
  it("the service runs in a shop transaction of the person, and the storage only selects", () => {
    expect(service).toContain("tx.inShopTx(userId, shopId,");
    expect(repo).not.toMatch(/\b(insert|update|delete)\b/i);
    expect(repo).toMatch(/from public\.ai_notes where shop_id = \$1 and conversation_id = \$2/);
    expect(service).not.toMatch(/inJobTx|inAgentTx|writeAudit/);
  });
  it("the contract holds no agent, run or shop, and is mounted behind sign-in with its service wired in the server", () => {
    expect(contract).not.toMatch(/agent_id|run_id|shop_id/);
    expect(app).toContain(
      'api.use("/shops/:shopId/ai/notes", aiNotesRouter(store, deps.notesService ?? unavailableNotesService, limits));',
    );
    expect(server).toContain("notesService: createNotesService({ tx, repo: pgNotesRepo })");
  });
  it("both screens show a note as plain text only", () => {
    for (const src of [web, phone]) {
      expect(src).toContain("useAiNotes(shop.id, conversationId)");
      expect(src).not.toMatch(/dangerouslySetInnerHTML|innerHTML|Linking\.openURL/);
    }
    expect(web).toContain("{n.text}");
    expect(phone).toContain("{n.text}");
  });
  it("the texts exist in both languages", () => {
    const en = read("../../../shared/src/i18n/resources/en.ts");
    const ur = read("../../../shared/src/i18n/resources/ur.ts");
    for (const k of ["title", "hint", "empty", "by", "failed"]) {
      expect(en, k).toMatch(new RegExp(`aiNotes: \\{[\\s\\S]*?${k}: `));
      expect(ur, k).toMatch(new RegExp(`aiNotes: \\{[\\s\\S]*?${k}: `));
    }
  });
});
