import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 143: text checks over the follow-up tasks routes, service, storage and screens. They fail when a route loses its permission or rate limit, reads the shop or the person from the request, creates, edits,
// reopens or deletes a task, finishes more than the three allowed columns, or when a screen shows a title as markup.
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const read = (p: string): string => readFileSync(new URL(p, import.meta.url), "utf8");
const route = strip(read("./ai-followups.ts"));
const service = strip(read("../modules/ai/followups/service.ts"));
const repo = strip(read("../modules/ai/followups/repo.ts"));
const contract = strip(read("../../../shared/src/ai-followups/api.ts"));
const app = strip(read("../app.ts"));
const server = strip(read("../server.ts"));
const web = strip(read("../../../frontend/app/conversations-panel.tsx"));
const phone = strip(read("../../../mobile/src/components/conversations-panel.tsx"));
const count = (s: string, re: RegExp): number => (s.match(re) ?? []).length;

describe("follow-up tasks routes", () => {
  it("exactly two routes: a read with conversations.read and a finish with messages.send, both rate limited; nothing creates, edits or deletes", () => {
    expect(count(route, /router\.(get|post|put|patch|delete)\(/g)).toBe(2);
    expect(route).toContain(
      'router.get("/", requireShop(identity, "conversations.read"), limits.shop,',
    );
    expect(route).toContain(
      'router.post("/:taskId/done", requireShop(identity, "messages.send"), limits.shop, limits.conversations,',
    );
    expect(route).not.toMatch(/router\.(put|patch|delete)\(/);
  });
  it("the person is the verified token, the shop is the membership, the only inputs are the conversation, a page size and the task in the path", () => {
    expect(route).not.toMatch(/req\.params\["shop|req\.query\.(shop|agent|user)/);
    expect(route).toContain("getShop(req).id");
    expect(route).toContain("getAuth(req).userId");
    expect(count(route, /req\.query/g)).toBe(1);
    expect(route).toContain("parse(markFollowupDoneRequestSchema, req.body ?? {})");
    expect(contract).not.toMatch(/agent_id|run_id|shop_id|done_by/);
  });
  it("the service runs in a shop transaction of the person; finishing writes one audit row only when something changed", () => {
    expect(count(service, /tx\.inShopTx\(userId, shopId,/g)).toBe(2);
    expect(service).toContain("if (r.changed) {");
    expect(service).toContain('action: "followup_task.done"');
    expect(service).not.toMatch(/inJobTx|inAgentTx/);
  });
  it("the storage reads, and its one change is open to done on three columns, pinned to the shop and to open tasks; it never inserts or deletes", () => {
    const updates = [
      ...repo.matchAll(/update public\.(\w+) set ([^`]*?) where ([^`]*?) returning/g),
    ];
    expect(updates).toHaveLength(1);
    expect(updates[0]?.[1]).toBe("followup_tasks");
    expect(updates[0]?.[2]).toBe("status = 'done', done_at = now(), done_by = $3");
    expect(updates[0]?.[3]).toBe("shop_id = $1 and id = $2 and status = 'open'");
    expect(repo).not.toMatch(/\b(insert into|delete from)\b/i);
    expect(repo).toMatch(
      /from public\.followup_tasks where shop_id = \$1 and conversation_id = \$2/,
    );
  });
  it("is mounted behind sign-in and its service is wired in the server", () => {
    expect(app).toContain(
      'api.use("/shops/:shopId/ai/followups", aiFollowupsRouter(store, deps.followupsService ?? unavailableFollowupsService, limits));',
    );
    expect(server).toContain(
      "followupsService: createFollowupsService({ tx, repo: pgFollowupsRepo })",
    );
  });
  it("both screens show a title as plain text only, and the finish button only for a person who may act on the conversation", () => {
    for (const src of [web, phone]) {
      expect(src).toContain("useFollowups(shop.id, conversationId)");
      expect(src).toContain("useMarkFollowupDone(shop.id)");
      expect(src).toContain('x.status === "open" && canAct');
      expect(src).toContain("canAct={canReply}");
      expect(src).not.toMatch(/dangerouslySetInnerHTML|innerHTML|Linking\.openURL/);
    }
    expect(web).toContain("{x.title}");
    expect(phone).toContain("{x.title}");
  });
  it("the texts exist in both languages", () => {
    const en = read("../../../shared/src/i18n/resources/en.ts");
    const ur = read("../../../shared/src/i18n/resources/ur.ts");
    for (const k of [
      "title",
      "open",
      "hint",
      "due",
      "noDue",
      "by",
      "markDone",
      "doneAt",
      "empty",
      "failed",
      "doneFailed",
    ]) {
      expect(en, k).toMatch(new RegExp(`followups: \\{[\\s\\S]*?${k}: `));
      expect(ur, k).toMatch(new RegExp(`followups: \\{[\\s\\S]*?${k}: `));
    }
  });
});
