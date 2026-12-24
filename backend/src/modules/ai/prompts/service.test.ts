import { describe, expect, it } from "vitest";
import { createPromptsService, mapPromptDbError, toSummary } from "./service.js";
import type { EvalRunRow, PromptRow, PromptsRepo } from "./repo.js";
import type { Queryable, TxRunner } from "../../../db/pool.js";
import type { OutboxEventInput } from "../../../jobs/outbox.js";
import { HttpError } from "../../../problem.js";

const SHOP = { id: "22222222-2222-4222-8222-222222222222" };
const USER = "11111111-1111-4111-8111-111111111111";
const ID = "33333333-3333-4333-8333-333333333333";
const RUN = "44444444-4444-4444-8444-444444444444";

const row = (over: Partial<PromptRow> = {}): PromptRow => ({
  id: ID,
  task: "customer_reply",
  agent_kind: "customer_chat",
  version: 1,
  status: "draft",
  output_schema_key: "reply_v1",
  content_hash: "a".repeat(64),
  content: "Be polite.",
  created_at: new Date("2026-11-21T10:00:00Z"),
  approved_at: null,
  activated_at: null,
  retired_at: null,
  retired_reason: null,
  previous_version_id: null,
  ...over,
});

function setup(
  initial: PromptRow | null,
  opts: { passedRun?: string | null; dbError?: unknown; evalSet?: boolean } = {},
) {
  let current = initial;
  const audits: { text: string; values: unknown[] }[] = [];
  const events: OutboxEventInput[] = [];
  const calls: string[] = [];
  const q: Queryable = {
    query: async (text, values) => {
      audits.push({ text, values: values ?? [] });
      return { rows: [], rowCount: 1 };
    },
  };
  const tx: TxRunner = {
    inUserTx: () => {
      throw new Error("not used");
    },
    inShopTx: async (_u, _s, fn) => fn(q),
    inJobTx: () => {
      throw new Error("not used");
    },
    inAgentTx: () => {
      throw new Error("not used");
    },
  };
  const next = (patch: Partial<PromptRow>) => {
    if (opts.dbError) throw opts.dbError;
    current = current ? { ...current, ...patch } : null;
    return current;
  };
  const repo: PromptsRepo = {
    list: async () => (current ? [current] : []),
    get: async (_q, _s, id) => (current && current.id === id ? current : null),
    evalRuns: async (): Promise<EvalRunRow[]> => [],
    create: async (_q, _s, b) => {
      current = row({ task: b.task, content: b.content, output_schema_key: b.outputSchemaKey });
      return current;
    },
    updateDraft: async (_q, _s, _id, b) => {
      calls.push("updateDraft");
      return next({ ...(b.content !== undefined ? { content: b.content } : {}) });
    },
    setStatus: async (_q, _s, _id, status) => {
      calls.push(`setStatus ${status}`);
      return next({ status: status as PromptRow["status"] });
    },
    approve: async (_q, _s, _id, b) => {
      calls.push(`approve ${b.evalRunId} ${b.userId}`);
      return next({ status: "approved", approved_at: new Date() });
    },
    retire: async (_q, _s, _id, reason) => {
      calls.push("retire");
      return next({ status: "retired", retired_reason: reason });
    },
    latestPassedRun: async () => (opts.passedRun === undefined ? RUN : opts.passedRun),
    agentOf: async () => null,
  };
  const svc = createPromptsService({
    tx,
    repo,
    outbox: {
      enqueue: async (_q, input) => {
        events.push(input);
        return { id: "e1", inserted: true };
      },
    },
    hasEvalSet: () => opts.evalSet !== false,
  });
  const auditActions = () =>
    audits.filter((a) => a.text.includes("insert into public.audit_logs")).map((a) => a.values);
  return { svc, events, calls, auditActions };
}

describe("PromptsService", () => {
  it("the summary has no text and the detail has it", async () => {
    const { svc } = setup(row());
    expect(Object.keys(toSummary(row()))).not.toContain("content");
    expect((await svc.list(USER, SHOP)).prompts[0]).not.toHaveProperty("content");
    expect(await svc.get(USER, SHOP, ID)).toMatchObject({ content: "Be polite.", eval_runs: [] });
  });

  it("a prompt of another shop or an unknown id is 404", async () => {
    const { svc } = setup(row());
    await expect(svc.get(USER, SHOP, "99999999-9999-4999-8999-999999999999")).rejects.toMatchObject(
      { status: 404, code: "prompt_not_found" },
    );
  });

  it("create writes one audit row with the hash and never the text", async () => {
    const { svc, auditActions } = setup(null);
    await svc.create(
      USER,
      SHOP,
      {
        task: "customer_reply",
        agent_kind: "customer_chat",
        content: "SECRET RULES",
        output_schema_key: "reply_v1",
      },
      "req-1",
    );
    const a = auditActions();
    expect(a).toHaveLength(1);
    expect(JSON.stringify(a[0])).not.toContain("SECRET RULES");
    expect(JSON.stringify(a[0])).toContain("prompt.create");
  });

  it("only a draft can be edited", async () => {
    const { svc, calls } = setup(row({ status: "evaluating" }));
    await expect(svc.update(USER, SHOP, ID, { content: "x" })).rejects.toMatchObject({
      status: 409,
      code: "prompt_frozen",
    });
    expect(calls).not.toContain("updateDraft");
  });

  it("submit moves a draft to evaluating AND queues the evaluation job in the same transaction", async () => {
    const { svc, events, calls, auditActions } = setup(row());
    const out = await svc.submit(USER, SHOP, ID, "req-2");
    expect(out.status).toBe("evaluating");
    expect(calls).toContain("setStatus evaluating");
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      shopId: SHOP.id,
      eventType: "ai.prompt_eval",
      aggregateType: "prompt_version",
      aggregateId: ID,
      payload: { versionId: ID },
    });
    expect(auditActions()).toHaveLength(1);
  });

  it("submit is refused, with nothing queued, for a task without an evaluation set and for a prompt that is not a draft", async () => {
    const none = setup(row(), { evalSet: false });
    await expect(none.svc.submit(USER, SHOP, ID)).rejects.toMatchObject({
      status: 422,
      code: "no_evaluation_set",
    });
    expect(none.events).toHaveLength(0);
    const notDraft = setup(row({ status: "approved" }));
    await expect(notDraft.svc.submit(USER, SHOP, ID)).rejects.toMatchObject({
      status: 409,
      code: "move_not_allowed",
    });
    expect(notDraft.events).toHaveLength(0);
  });

  it("approve needs a passed evaluation run; with one it passes the run and the signed-in user to the database", async () => {
    const no = setup(row({ status: "evaluating" }), { passedRun: null });
    await expect(no.svc.approve(USER, SHOP, ID)).rejects.toMatchObject({
      status: 409,
      code: "no_passed_evaluation",
    });
    const yes = setup(row({ status: "evaluating" }));
    expect((await yes.svc.approve(USER, SHOP, ID)).status).toBe("approved");
    expect(yes.calls).toContain(`approve ${RUN} ${USER}`);
    const draft = setup(row());
    await expect(draft.svc.approve(USER, SHOP, ID)).rejects.toMatchObject({
      code: "move_not_allowed",
    });
  });

  it("activate works for approved (new) and retired (rollback) and for nothing else", async () => {
    for (const status of ["approved", "retired"] as const)
      expect((await setup(row({ status })).svc.activate(USER, SHOP, ID)).status).toBe("active");
    for (const status of ["draft", "evaluating", "active"] as const)
      await expect(setup(row({ status })).svc.activate(USER, SHOP, ID)).rejects.toMatchObject({
        code: "move_not_allowed",
      });
  });

  it("every move writes exactly one audit row; a failing move writes none", async () => {
    const ok = setup(row({ status: "approved" }));
    await ok.svc.retire(USER, SHOP, ID, { reason: "complaints" });
    expect(ok.auditActions()).toHaveLength(1);
    const bad = setup(row({ status: "approved" }), {
      dbError: Object.assign(new Error("x"), { code: "CD036" }),
    });
    await expect(bad.svc.retire(USER, SHOP, ID, { reason: "r" })).rejects.toMatchObject({
      code: "move_not_allowed",
    });
    expect(bad.auditActions()).toHaveLength(0);
  });
});

describe("mapPromptDbError", () => {
  it("gives clear answers for the database codes of migration 27 and leaves other errors alone", () => {
    const e = (code: string) => mapPromptDbError(Object.assign(new Error("x"), { code }));
    expect(e("CD033")).toMatchObject({ status: 409, code: "prompt_not_allowed" });
    expect(e("CD034")).toMatchObject({ status: 409, code: "prompt_frozen" });
    expect(e("CD035")).toMatchObject({ status: 409, code: "approval_refused" });
    expect(e("CD036")).toMatchObject({ status: 409, code: "move_not_allowed" });
    expect(e("23514")).toMatchObject({ status: 422 });
    expect(e("23505")).toMatchObject({ status: 409, code: "conflict" });
    const other = new Error("boom");
    expect(mapPromptDbError(other)).toBe(other);
    expect(mapPromptDbError(new HttpError(404, "prompt_not_found", "x"))).toBeInstanceOf(HttpError);
  });
});
