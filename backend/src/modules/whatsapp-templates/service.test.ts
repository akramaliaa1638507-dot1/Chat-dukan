import { beforeEach, describe, expect, it } from "vitest";
import { HttpError } from "../../problem.js";
import { FakePrivacyEnv } from "../../test-support/fake-privacy.js";
import {
  FakeCredentials,
  FakeGraph,
  FakeWhatsAppAccounts,
} from "../../test-support/fake-whatsapp-connection.js";
import { FakeTemplates } from "../../test-support/fake-whatsapp-templates.js";
import { GraphError } from "../whatsapp-connection/graph.js";
import { createWhatsAppTemplatesService } from "./service.js";
import type { WhatsAppTemplatesService } from "./service.js";

const USER = "11111111-1111-4111-8111-111111111111";
const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const BODY = {
  name: "order_ready",
  language_code: "en",
  category: "utility" as const,
  body: "Hello {{1}}, your order {{2}} is ready",
  examples: ["Ayesha", "A-17"],
};

let env: FakePrivacyEnv;
let accounts: FakeWhatsAppAccounts;
let templates: FakeTemplates;
let graph: FakeGraph;
let creds: FakeCredentials;
let svc: WhatsAppTemplatesService;
let accountId: string;

const make = (o: { graph?: boolean; credentials?: boolean } = {}) =>
  createWhatsAppTemplatesService({
    tx: env.tx,
    repo: templates,
    accounts,
    graph: o.graph === false ? null : graph,
    credentials: o.credentials === false ? null : creds,
  });

async function rejection(p: Promise<unknown>): Promise<HttpError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof HttpError) return e;
    throw e;
  }
  throw new Error("expected a rejection");
}

beforeEach(() => {
  env = new FakePrivacyEnv();
  accounts = new FakeWhatsAppAccounts(env);
  templates = new FakeTemplates(env);
  graph = new FakeGraph();
  creds = new FakeCredentials();
  creds.get = () => Promise.resolve("tok-business");
  accounts.seed(SHOP, "5550001", "connected");
  const row = accounts.rows[0];
  if (!row) throw new Error("no account");
  row.capabilities = { waba_id: "777" };
  accountId = row.id;
  svc = make();
});

describe("list", () => {
  it("lists this shop's templates with the number of values each needs", async () => {
    templates.seed(SHOP, accountId, { name: "a", body: "Hi {{1}} {{2}}" });
    templates.seed("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", accountId, { name: "other_shop" });
    const out = await svc.list(USER, { id: SHOP });
    expect(out.templates.map((t) => [t.name, t.variables])).toEqual([["a", 2]]);
  });
});

describe("listApproved (phase 22E)", () => {
  it("returns only approved templates of this shop, never pending, rejected, paused or another shop's", async () => {
    templates.seed(SHOP, accountId, { name: "ok_one", status: "approved" });
    templates.seed(SHOP, accountId, { name: "waiting", status: "pending" });
    templates.seed(SHOP, accountId, { name: "refused", status: "rejected" });
    templates.seed(SHOP, accountId, { name: "stopped", status: "paused" });
    templates.seed("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", accountId, {
      name: "other_shop",
      status: "approved",
    });
    const out = await svc.listApproved(USER, { id: SHOP });
    expect(out.templates.map((t) => t.name)).toEqual(["ok_one"]);
  });
});

describe("create", () => {
  it("sends the template to Meta with its examples, stores it as pending with Meta's id, and audits labels only", async () => {
    const out = await svc.create(USER, { id: SHOP }, BODY, "req-1");
    expect(graph.created).toEqual([
      {
        token: "tok-business",
        wabaId: "777",
        template: {
          name: "order_ready",
          language: "en",
          category: "utility",
          body: BODY.body,
          examples: BODY.examples,
        },
      },
    ]);
    expect(out.templates).toMatchObject([{ name: "order_ready", status: "pending", variables: 2 }]);
    expect(templates.rows[0]?.external_id).toBe("tpl-1");
    expect(env.audits.map((a) => a.action)).toEqual(["whatsapp.template_create"]);
    expect(JSON.stringify(env.audits)).not.toMatch(/tok-business|Hello|Ayesha/);
  });

  it("refuses without a connected number (409) and without the Meta settings (503), calling nothing", async () => {
    accounts.rows[0]!.status = "disabled";
    expect((await rejection(svc.create(USER, { id: SHOP }, BODY))).code).toBe(
      "whatsapp_not_connected",
    );
    accounts.rows[0]!.status = "connected";
    expect((await rejection(make({ graph: false }).create(USER, { id: SHOP }, BODY))).code).toBe(
      "whatsapp_not_configured",
    );
    expect(
      (await rejection(make({ credentials: false }).create(USER, { id: SHOP }, BODY))).code,
    ).toBe("whatsapp_not_configured");
    expect(graph.calls).toHaveLength(0);
  });

  it("refuses a name and language that exist already, before calling Meta", async () => {
    templates.seed(SHOP, accountId, { name: "order_ready", language_code: "en" });
    expect((await rejection(svc.create(USER, { id: SHOP }, BODY))).code).toBe(
      "whatsapp_template_exists",
    );
    expect(graph.calls).toHaveLength(0);
  });

  it("maps Meta's no to 422 and a failure to reach Meta to 502, and stores nothing", async () => {
    graph.failCreateTemplate = new GraphError("rejected", 400);
    expect([(await rejection(svc.create(USER, { id: SHOP }, BODY))).status]).toEqual([422]);
    graph.failCreateTemplate = new GraphError("unavailable", 503);
    expect((await rejection(svc.create(USER, { id: SHOP }, BODY))).status).toBe(502);
    expect(templates.rows).toHaveLength(0);
  });
});

describe("sync", () => {
  it("takes Meta's current status of each known template, and ignores templates we do not have", async () => {
    templates.seed(SHOP, accountId, { name: "order_ready", status: "pending" });
    templates.seed(SHOP, accountId, { name: "promo", status: "approved" });
    graph.remoteTemplates = [
      { id: "t1", name: "order_ready", language: "en", status: "APPROVED", rejected_reason: null },
      {
        id: "t2",
        name: "promo",
        language: "en",
        status: "REJECTED",
        rejected_reason: "INVALID_FORMAT",
      },
      {
        id: "t3",
        name: "made_elsewhere",
        language: "en",
        status: "APPROVED",
        rejected_reason: null,
      },
    ];
    const out = await svc.sync(USER, { id: SHOP });
    expect(out.templates.map((t) => [t.name, t.status, t.rejected_reason]).sort()).toEqual([
      ["order_ready", "approved", null],
      ["promo", "rejected", "INVALID_FORMAT"],
    ]);
    expect(templates.rows).toHaveLength(2);
  });

  it("an unknown Meta word never becomes approved", async () => {
    templates.seed(SHOP, accountId, { name: "order_ready", status: "pending" });
    graph.remoteTemplates = [
      {
        id: "t1",
        name: "order_ready",
        language: "en",
        status: "SOMETHING_NEW",
        rejected_reason: null,
      },
    ];
    expect((await svc.sync(USER, { id: SHOP })).templates[0]?.status).toBe("pending");
  });

  it("a failure to reach Meta changes nothing", async () => {
    templates.seed(SHOP, accountId, { name: "order_ready", status: "approved" });
    graph.failListTemplates = new GraphError("unavailable", 500);
    expect((await rejection(svc.sync(USER, { id: SHOP }))).status).toBe(502);
    expect(templates.rows[0]?.status).toBe("approved");
  });
});
