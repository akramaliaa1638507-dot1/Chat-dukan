import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 124: text checks over the recommendation routes, service, storage and migration 52. They fail when a route loses its permission or rate limit, reads the shop or the person
// from the request, reaches the database or a refund move other than "open", names a status or an amount ceiling, offers the AI a way to decide, or is not mounted behind sign-in.
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const read = (p: string): string => readFileSync(new URL(p, import.meta.url), "utf8");
const route = strip(read("./ai-recommendations.ts"));
const service = strip(read("../modules/ai/recommendations/service.ts"));
const repo = strip(read("../modules/ai/recommendations/repo.ts"));
const sharedApi = strip(read("../../../shared/src/ai-recommendations/api.ts"));
const app = strip(read("../app.ts"));
const server = strip(read("../server.ts"));
const sql = read(
  "../../../supabase/migrations/20261215120000_ai_recommendation_decisions.sql",
).replace(/^--.*$/gm, "");
const count = (s: string, re: RegExp): number => (s.match(re) ?? []).length;

describe("recommendation routes", () => {
  it("four routes: reading needs payments.read, the two decisions need refunds.approve, each with the shop rate limit", () => {
    expect(count(route, /router\.(get|post)\(/g)).toBe(4);
    expect(count(route, /requireShop\(identity, "payments\.read"\)/g)).toBe(2);
    expect(count(route, /requireShop\(identity, "refunds\.approve"\)/g)).toBe(2);
    expect(count(route, /limits\.shop,/g)).toBe(4);
  });
  it("the person is only the verified token and the shop only the membership; only the list reads the query", () => {
    expect(route).not.toMatch(
      /req\.params\["shop|req\.body\.(shop|user)|b\.(shop|user|decided)_?(id|by)?/,
    );
    expect(count(route, /getShop\(req\)\.id/g)).toBeGreaterThanOrEqual(4);
    expect(count(route, /getAuth\(req\)\.userId/g)).toBeGreaterThanOrEqual(4);
    expect(count(route, /req\.query/g)).toBe(1);
    expect(route).toContain("parse(listRecommendationsQuerySchema, req.query)");
  });
  it("the route never reaches the database, the refund moves or the AI", () => {
    expect(route).not.toMatch(
      /\.query\(|inShopTx|inJobTx|inAgentTx|\bpool\b|approve\(|complete\(|\.fail\(|reject\(|outbox|gateway/i,
    );
  });
  it("the contract is strict and names no status, ceiling, currency, payment or person in a request", () => {
    expect(count(sharedApi, /\.strict\(\)/g)).toBeGreaterThanOrEqual(3);
    const requests = [
      ...sharedApi.matchAll(
        /export const (dismiss|convert)Recommendation\w*Schema = z\.object\(\{([\s\S]*?)\}\)\.strict\(\)/g,
      ),
    ].map((m) => m[2] ?? "");
    expect(requests).toHaveLength(2);
    for (const r of requests)
      expect(r).not.toMatch(/status|max_refundable|currency|payment_id|decided|shop_id|user_id/);
  });
  it("it is mounted behind sign-in with the real service wired in the server", () => {
    expect(app).toContain(
      'api.use("/shops/:shopId/ai/recommendations", aiRecommendationsRouter(store, deps.recommendationsService ?? unavailableRecommendationsService, limits));',
    );
    expect(server).toContain("recommendationsService: createRecommendationsService(");
  });
});

describe("recommendation service and storage", () => {
  it("the service may only OPEN a refund request; it never approves, completes, fails or rejects one, and has no AI, job or outbox path", () => {
    expect(service).toContain('Pick<RefundsService, "open">');
    expect(service).not.toMatch(/refunds\.(approve|complete|fail|reject|get|listFor)/);
    expect(service).not.toMatch(/inJobTx|inAgentTx|outbox|kind: "ai"|kind: "system"/);
    expect(count(service, /refunds\.open\(/g)).toBe(1);
    expect(service).toContain('{ kind: "merchant", userId }');
  });
  it("the amount can only go down: a ceiling check sits before the refund is opened", () => {
    const ceiling = service.indexOf("amountMinor > rec.maxRefundableMinor");
    const open = service.indexOf("refunds.open(");
    expect(ceiling).toBeGreaterThan(-1);
    expect(open).toBeGreaterThan(ceiling);
  });
  it("storage writes only the decision columns, always with the shop, the version and the open status, and never inserts or deletes", () => {
    const updates = [
      ...repo.matchAll(/update public\.ai_recommendations set ([\s\S]*?) where /g),
    ].map((m) => m[1] ?? "");
    expect(updates).toHaveLength(2);
    for (const u of updates)
      for (const col of [...u.matchAll(/(\w+) = /g)].map((m) => m[1]))
        expect(["status", "status_reason", "decided_by", "converted_to_id"]).toContain(col);
    expect(count(repo, /shop_id = \$1 and id = \$2 and version = \$3 and status = 'open'/g)).toBe(
      2,
    );
    expect(repo).not.toMatch(
      /insert into|delete from|suggested_amount_minor =|max_refundable_minor =|rationale =/,
    );
  });
});

describe("migration 52", () => {
  it("gives the API update rights on the four decision columns only, and the worker nothing", () => {
    expect(sql).toContain(
      "grant update (status, status_reason, decided_by, converted_to_id) on public.ai_recommendations to app_api;",
    );
    expect(sql).not.toMatch(/to app_worker/);
    expect(sql).not.toMatch(/grant [a-z, ]*(insert|delete)/);
    expect(sql).toMatch(
      /create policy ai_recommendations_api_decide on public\.ai_recommendations for update to app_api[\s\S]*array\['refunds\.approve'\][\s\S]*with check[\s\S]*array\['refunds\.approve'\]/,
    );
  });
  it("the trigger lets only a person with refunds.approve move open to dismissed or converted, freezes everything else and checks the refund", () => {
    expect(sql).toContain("private.current_actor_type() <> 'user'");
    expect(sql).toContain("private.current_user_id() is distinct from new.decided_by");
    expect(sql).toContain("'refunds.approve' = any (v_perms)");
    expect(sql).toContain("old.status = 'open' and new.status in ('dismissed', 'converted')");
    expect(sql).toMatch(/r\.payment_id = old\.payment_id and r\.requested_by_type = 'merchant'/);
    for (const col of [
      "suggested_amount_minor",
      "max_refundable_minor",
      "reason_code",
      "rationale",
      "evidence",
      "payment_id",
      "order_id",
      "currency",
    ])
      expect(sql, col).toContain(`new.${col}`);
    expect(sql).toContain("new.version := old.version + 1;");
    expect(sql).toContain("security definer");
    expect(sql).toContain("set search_path = ''");
  });
  it("makes no refund, changes no payment, writes no message", () => {
    expect(sql).not.toMatch(/\b(insert into|delete from)\s+public\./i);
    expect(sql).not.toMatch(
      /update\s+public\.(refunds|payments|orders|returns|deliveries|messages)/i,
    );
    expect(sql).not.toMatch(/outbox|notify|pg_notify/i);
  });
  it("the SQL check is in the runner", () => {
    expect(read("../../../supabase/tests/run-all.sh")).toContain(
      " ai_recommendation_decisions.sql ",
    );
  });
});
