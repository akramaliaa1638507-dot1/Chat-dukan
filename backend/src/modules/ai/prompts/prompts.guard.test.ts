import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  PROMPT_STATUSES,
  PROMPT_TRANSITIONS,
  EVAL_OUTCOMES,
  PROMPT_SCOPES,
} from "@chatdukan/shared";

/** Plain text checks over migration 27 (phase 25A). They fail when the database rules and the shared rules drift apart, or when somebody weakens a rule. */
const sql = readFileSync(
  new URL("../../../../../supabase/migrations/20261121120000_prompt_versions.sql", import.meta.url),
  "utf8",
);
const guard =
  /create function private\.prompt_versions_guard\(\)(.*?)\n\$\$;/s.exec(sql)?.[1] ?? "";
const evalGuard =
  /create function private\.prompt_eval_runs_guard\(\)(.*?)\n\$\$;/s.exec(sql)?.[1] ?? "";

function listOf(re: RegExp, text: string): string[] {
  const m = re.exec(text)?.[1] ?? "";
  return [...m.matchAll(/'([a-z_]+)'/g)].map((x) => x[1] as string);
}

describe("prompt versions migration (phase 25A)", () => {
  it("the guard bodies were found", () => {
    expect(guard.length).toBeGreaterThan(1000);
    expect(evalGuard.length).toBeGreaterThan(500);
  });

  it("states, scopes and outcomes match the shared lists", () => {
    expect(
      listOf(/status text not null default 'draft' check \(status in \(([^)]*)\)/, sql),
    ).toEqual([...PROMPT_STATUSES]);
    expect(listOf(/scope_type text not null check \(scope_type in \(([^)]*)\)/, sql)).toEqual([
      ...PROMPT_SCOPES,
    ]);
    expect(
      listOf(/outcome text not null default 'pending' check \(outcome in \(([^)]*)\)/, sql),
    ).toEqual([...EVAL_OUTCOMES]);
  });

  it("the allowed moves in the guard are exactly the moves of the shared table", () => {
    const fromSql = new Set<string>();
    for (const m of guard.matchAll(
      /(?:if|elsif) old\.status (?:= '([a-z]+)'|in \(([^)]*)\)) and new\.status = '([a-z]+)' then/g,
    )) {
      const froms = m[1]
        ? [m[1]]
        : [...(m[2] ?? "").matchAll(/'([a-z]+)'/g)].map((x) => x[1] as string);
      // The draft-to-draft branch only covers editing the text; it is not a move.
      for (const f of froms) if (f !== m[3]) fromSql.add(`${f}>${m[3]}`);
    }
    const fromTs = new Set<string>();
    for (const [from, tos] of Object.entries(PROMPT_TRANSITIONS))
      for (const to of tos) fromTs.add(`${from}>${to}`);
    expect([...fromSql].sort()).toEqual([...fromTs].sort());
  });

  it("only a human (or the owner role) changes prompt versions; only the runner (or the owner role) writes evaluation runs", () => {
    expect(guard).toMatch(/v_actor not in \('user', 'owner'\)/);
    expect(guard).not.toMatch(/'ai'/);
    expect(evalGuard).toMatch(/v_actor not in \('system', 'owner'\)/);
    expect(evalGuard).not.toMatch(/'user'/);
  });

  it("approval checks the run, the text hash, the approver and refuses a stranger as approver", () => {
    expect(guard).toMatch(/v_run\.outcome <> 'passed'/);
    expect(guard).toMatch(/v_run\.content_hash <> old\.content_hash/);
    expect(guard).toMatch(/v_run\.prompt_version_id <> old\.id/);
    expect(guard).toMatch(/new\.approved_by is distinct from private\.current_user_id\(\)/);
    expect(guard).toMatch(/private\.prompt_approver_ok\(/);
    expect(sql).toMatch(/rp\.permission_key = 'ai\.approve'/);
  });

  it("the text and the hash are frozen after the draft state, and the hash is computed by the database", () => {
    expect(guard).toMatch(/the text of a prompt version cannot change after the draft state/);
    expect(guard).toMatch(
      /new\.content_hash := encode\(sha256\(convert_to\(new\.content, 'UTF8'\)\), 'hex'\)/,
    );
    expect(sql).toMatch(
      /grant update \(content, output_schema_key, status, eval_run_id, approved_by, approved_at, activated_at, retired_at, retired_reason, previous_version_id\)/,
    );
    expect(sql).not.toMatch(/grant update \([^)]*content_hash/);
    expect(sql).not.toMatch(/grant update \([^)]*\b(version|task|agent_kind|scope_type|shop_id)\b/);
  });

  it("one active version per slot, and no delete grant anywhere", () => {
    expect(sql).toMatch(
      /create unique index prompt_versions_one_active[^;]*where status = 'active'/s,
    );
    expect(sql).not.toMatch(/grant [^;]*\bdelete\b[^;]*prompt_(versions|eval_runs)/i);
    expect(sql).not.toMatch(
      /grant [^;]*on public\.prompt_(versions|eval_runs)[^;]*to app_platform_ai/i,
    );
  });

  it("the worker cannot change prompt versions, the API cannot write evaluation results", () => {
    expect(sql).toMatch(/grant select on public\.prompt_versions to app_worker;/);
    expect(sql).toMatch(/grant select on public\.prompt_eval_runs to app_api;/);
    expect(sql).toMatch(/grant select, insert on public\.prompt_eval_runs to app_worker;/);
    expect(sql).not.toMatch(
      /grant [^;]*(insert|update)[^;]*on public\.prompt_eval_runs to app_api/i,
    );
  });

  it("an evaluation pass needs real cases, a score at the threshold and a finish time, and a finished run is frozen", () => {
    expect(sql).toMatch(
      /outcome <> 'passed' or \(cases_total > 0 and score_milli >= threshold_milli and finished_at is not null\)/,
    );
    expect(evalGuard).toMatch(/a finished evaluation run cannot change/);
  });

  it("the reader is for the worker only and fails closed on a foreign shop", () => {
    expect(sql).toMatch(
      /grant execute on function private\.ai_get_active_prompts\(uuid, text, text\) to app_worker;/,
    );
    expect(sql).toMatch(/p_shop is distinct from private\.current_shop_id\(\) then null/);
  });

  it("platform rows are invisible to the backend roles (policies pin shop scope)", () => {
    expect(sql).toMatch(
      /create policy prompt_versions_backend_all[^;]*scope_type = 'shop' and shop_id = private\.current_shop_id\(\)/s,
    );
    expect(sql).toMatch(
      /create policy prompt_eval_runs_backend_all[^;]*scope_type = 'shop' and shop_id = private\.current_shop_id\(\)/s,
    );
  });
});

/** Phase 25B: the prompt check of the gateway, the evaluation runner and migration 28. */
const m28 = readFileSync(
  new URL(
    "../../../../../supabase/migrations/20261121130000_ai_runs_prompt_versions.sql",
    import.meta.url,
  ),
  "utf8",
);
const dir = new URL("./", import.meta.url);
const gatewayDir = new URL("../gateway/", import.meta.url);
const code = (u: URL, f: string) => readFileSync(new URL(f, u), "utf8");
const promptFiles = readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));

describe("prompt calls and evaluation (phase 25B)", () => {
  it("migration 28 adds only ids, a repair flag and the no_prompt status to the run row: no text", () => {
    expect(m28).toMatch(/add column shared_prompt_id uuid/);
    expect(m28).toMatch(/add column shop_prompt_id uuid/);
    expect(m28).toMatch(/add column is_repair boolean not null default false/);
    expect(m28).toMatch(/'no_route', 'no_prompt', 'provider_failed', 'bad_output'/);
    expect(m28).not.toMatch(/add column [a-z_]*(content|text|answer|body|message)\b/i);
  });

  it("the gateway looks up the prompt AFTER the kill switch and the budget and BEFORE the route, and fails closed", () => {
    const g = code(gatewayDir, "gateway.ts");
    expect(g.indexOf("ports.budget")).toBeLessThan(g.indexOf("getActivePrompts"));
    expect(g.indexOf("getActivePrompts")).toBeLessThan(g.indexOf("getRoute"));
    expect(g).toMatch(/catch \{ active = null; \}/);
    expect(g).toMatch(/if \(!active\.shared\) return refuse\("no_prompt"/);
    expect(g).toMatch(/schema_mismatch/);
  });

  it("the repair attempt happens once, only for bad output, and sends back no provider text", () => {
    const g = code(gatewayDir, "gateway.ts");
    expect(g.match(/run\(\{ \.\.\.input, user: withRepairNote/g)).toHaveLength(1);
    expect(g).toMatch(/first\.status !== "bad_output"/);
    expect(code(dir, "compose.ts")).not.toMatch(/\$\{(data|answer|raw|issues|error)/);
  });

  it("the system text is built only by composeSystemText: no string joining of prompt text in the gateway", () => {
    const g = code(gatewayDir, "gateway.ts");
    expect(g).toMatch(/composeSystemText\(active\.shared, active\.shop\)/);
    expect(g).not.toMatch(/\.content/);
  });

  it("the prompts module never talks to a provider, never logs and never reads the environment", () => {
    for (const f of promptFiles) {
      const t = code(dir, f);
      expect(t, f).not.toMatch(/\/provider\//);
      expect(t, f).not.toMatch(/console\.|logger|pino|process\.env/);
    }
  });

  it("the evaluation sets are plain data: a case holds no function, and the run row stores the set hash and the threshold", () => {
    const e = code(dir, "evaluation.ts");
    expect(e).toMatch(/export interface EvalCase \{[^}]*\}/s);
    expect(/export interface EvalCase \{([^}]*)\}/s.exec(e)?.[1] ?? "").not.toMatch(
      /=>|\bfunction\b/,
    );
    expect(code(dir, "eval-ports.ts")).toMatch(/eval_set_hash, threshold_milli/);
  });

  it("only the worker side writes evaluation runs: the SQL port runs in job transactions and never in a user transaction", () => {
    const t = code(dir, "eval-ports.ts");
    expect(t).toMatch(/inJobTx/);
    expect(t).not.toMatch(/inUserTx|inShopTx|inAgentTx/);
  });
});

/** Phase 25C: the routes, the audit rows and the evaluation job. */
const routesText = readFileSync(new URL("../../../routes/ai-prompts.ts", import.meta.url), "utf8");
const workerText = readFileSync(new URL("../../../worker.ts", import.meta.url), "utf8");

describe("prompt routes, audit and evaluation job (phase 25C)", () => {
  it("drafting, evaluation and reading need ai.manage; approving, activating and retiring need ai.approve", () => {
    const routes = [
      ...routesText.matchAll(
        /router\.(get|post|put)\("([^"]*)", requireShop\(identity, "([a-z.]+)"\)/g,
      ),
    ].map((m) => `${(m[1] as string).toUpperCase()} ${m[2]} ${m[3]}`);
    expect(routes.sort()).toEqual([
      "GET / ai.manage",
      "GET /:id ai.manage",
      "POST / ai.manage",
      "POST /:id/activate ai.approve",
      "POST /:id/approve ai.approve",
      "POST /:id/retire ai.approve",
      "POST /:id/revise ai.manage",
      "POST /:id/submit ai.manage",
      "PUT /:id ai.manage",
    ]);
  });

  it("no route reads a user, a shop, a state or an approver from the body or the URL", () => {
    expect(routesText).not.toMatch(/req\.body\.|req\.body\[/);
    expect(routesText).not.toMatch(/req\.params\["(shopId|userId)"\]/);
    expect(routesText).toMatch(/getAuth\(req\)\.userId/);
    expect(routesText).toMatch(/\.strict|createPromptRequestSchema/);
  });

  it("every state change goes through one function that writes its audit row in the same transaction, and no audit row holds the text", () => {
    const svc = code(dir, "service.ts");
    expect(svc).toMatch(/function move\(/);
    expect(svc.match(/writeAudit\(/g)).toHaveLength(2);
    const audits = [...svc.matchAll(/writeAudit\(q, \{([^]*?)\n\s*\}\);/g)].map(
      (m) => m[1] as string,
    );
    expect(audits).toHaveLength(2);
    for (const a of audits) expect(a).not.toMatch(/\bcontent\b(?!_hash)/);
    for (const action of [
      "prompt.update",
      "prompt.submit",
      "prompt.revise",
      "prompt.approve",
      "prompt.activate",
      "prompt.retire",
      "prompt.create",
    ])
      expect(svc).toContain(`"${action}"`);
  });

  it("sending to evaluation queues the job in the same transaction and only for a task that has an evaluation set", () => {
    const svc = code(dir, "service.ts");
    expect(svc.indexOf("hasEvalSet")).toBeLessThan(
      svc.indexOf('setStatus(q, shop.id, id, "evaluating")'),
    );
    expect(svc.indexOf('setStatus(q, shop.id, id, "evaluating")')).toBeLessThan(
      svc.indexOf("outbox.enqueue(q,"),
    );
  });

  it("the approval takes the run from the database (latest passed run of this exact text), never from the request", () => {
    expect(code(dir, "service.ts")).toMatch(/latestPassedRun\(q, shop\.id, id\)/);
    expect(code(dir, "repo.ts")).toMatch(/r\.content_hash = v\.content_hash/);
    expect(code(dir, "repo.ts")).toMatch(/r\.outcome = 'passed'/);
  });

  it("the evaluation judges the CANDIDATE text with gateway.call, never with callPrompt, and the handler is registered as an AI job in the worker", () => {
    const job = code(dir, "eval-job.ts");
    expect(job).toMatch(/gateway\.call\(/);
    expect(job).not.toMatch(/callPrompt\(/);
    expect(workerText).toMatch(/eventType: PROMPT_EVAL_EVENT, ai: true/);
    expect(workerText.indexOf("const aiGateway")).toBeLessThan(
      workerText.indexOf("const outboxHandlers"),
    );
  });

  it("the evaluation sets are code: the registry reads nothing from the database, a request or the environment", () => {
    const t = code(dir, "eval-sets.ts");
    expect(t).not.toMatch(/\.query\(|process\.env|req\.|db\/pool/);
  });

  it("the evaluation event carries ids only", () => {
    expect(code(dir, "service.ts")).toMatch(/payload: \{ versionId: id \}/);
  });
});
