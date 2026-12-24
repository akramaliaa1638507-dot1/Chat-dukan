import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 125: text checks over the assistant set-up routes, service and storage. They fail when a route loses `ai.manage` or its rate limits, reads the shop, the agent or a limit from the
// request, reaches the database directly, lets the assistant or a job change its own set-up, grants a tool outside the catalog, sets an autonomy above 1, or deletes anything.
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const read = (p: string): string => readFileSync(new URL(p, import.meta.url), "utf8");
const route = strip(read("./ai-assistant-setup.ts"));
const service = strip(read("../modules/ai/setup/service.ts"));
const repo = strip(read("../modules/ai/setup/repo.ts"));
const contract = strip(read("../../../shared/src/ai-setup/api.ts"));
const app = strip(read("../app.ts"));
const server = strip(read("../server.ts"));
const count = (s: string, re: RegExp): number => (s.match(re) ?? []).length;

describe("assistant set-up routes", () => {
  it("three routes, each needs ai.manage and both rate limits", () => {
    expect(count(route, /router\.(get|put|post|patch|delete)\(/g)).toBe(3);
    expect(count(route, /router\.(post|patch|delete)\(/g)).toBe(0);
    expect(
      count(route, /requireShop\(identity, "ai\.manage"\), limits\.shop, limits\.settings,/g),
    ).toBe(3);
  });
  it("the person is the token, the shop is the membership; the body names no agent, shop, person or limit", () => {
    expect(count(route, /getAuth\(req\)\.userId/g)).toBe(3);
    expect(count(route, /getShop\(req\)\.id/g)).toBe(3);
    expect(route).not.toMatch(/req\.query|req\.params\["shop|req\.body\.(shop|agent|user)/);
    const requests = [
      ...contract.matchAll(
        /export const (setAssistant|setToolGrant)\w*Schema = z\.object\(\{([\s\S]*?)\}\)\.strict\(\)/g,
      ),
    ].map((m) => m[2] ?? "");
    expect(requests).toHaveLength(2);
    for (const r of requests)
      expect(r).not.toMatch(/agent_id|shop_id|user_id|granted_by|kind|scope|config_version/);
    expect(contract).toContain("export const grantLimitsSchema = z.union([");
    expect(contract).toContain("z.object({ max_amount_minor:");
    expect(contract).toContain("z.object({ max_notes_per_day:");
    expect(contract).toContain("z.object({ max_handoffs_per_day:");
    expect(contract).toContain("z.object({ max_units_per_correction:");
    expect(contract).toContain("z.object({ max_followups_per_day:");
  });
  it("the route never reaches the database or the AI runtime", () => {
    expect(route).not.toMatch(
      /\.query\(|inShopTx|inJobTx|inAgentTx|\bpool\b|outbox|gateway|executor/i,
    );
  });
  it("autonomy above 3 cannot be set and the catalog holds no forbidden tool and exactly one sensitive tool (phase 145: the price change)", () => {
    expect(contract).toContain(
      "autonomy_level: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)])",
    );
    expect(contract).not.toMatch(/risk_class: "forbidden"/);
    expect([...contract.matchAll(/risk_class: "sensitive"/g)]).toHaveLength(1);
    expect(contract).toContain(
      '{ key: "catalog.price_change", risk_class: "sensitive", required_permission: "catalog.write" }',
    );
    expect([...contract.matchAll(/risk_class: "bounded_write"/g)]).toHaveLength(5);
  });
  it("it is mounted on its own path, not on the thread routes, with the real service wired in the server", () => {
    expect(app).toContain(
      'api.use("/shops/:shopId/ai/assistant-setup", aiAssistantSetupRouter(store, deps.assistantSetupService ?? unavailableSetupService, limits));',
    );
    expect(server).toContain(
      "assistantSetupService: createSetupService({ tx, repo: pgSetupRepo }),",
    );
  });
});

describe("assistant set-up service and storage", () => {
  it("only people: shop transactions of the person, no job or agent transaction, no outbox", () => {
    expect(service).not.toMatch(/inJobTx|inAgentTx|inUserTx|outbox/);
    expect(count(service, /tx\.inShopTx\(/g)).toBe(1);
  });
  it("only catalog tools are granted and the assistant must exist first", () => {
    const check = service.indexOf("ASSISTANT_TOOL_KEYS.includes(toolKey)");
    const write = service.indexOf("repo.setGrant(");
    expect(check).toBeGreaterThan(-1);
    expect(write).toBeGreaterThan(check);
    expect(service).toContain('"assistant_not_set_up"');
  });
  it("storage writes only ai_agents and ai_tool_grants, never deletes, and the merchant assistant of a shop only", () => {
    expect(repo).not.toMatch(/delete from|truncate|drop /i);
    const tables = [...repo.matchAll(/(?:insert into|update) public\.(\w+)/g)].map((m) => m[1]);
    expect([...new Set(tables)].sort()).toEqual(["ai_agents", "ai_tool_grants"]);
    expect(repo).toContain("'merchant_assistant'");
    expect(repo).not.toMatch(/customer_chat|company_assistant|scope_type = 'platform'/);
    expect(repo).not.toMatch(/limits\s*=\s*'/); // limits are never fixed text: they come from the request the service checked
  });
});
