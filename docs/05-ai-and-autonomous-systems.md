# 05 AI integration and the two autonomous AI systems

Status: design only (written in the architecture update after phase 4B). Nothing in this document has been implemented, built, run or tested. Provider facts (model names, prices, limits, terms, data rules) are from general knowledge and MUST be verified when each phase is built. This document is not legal advice. Phase labels such as 8A refer to the phase table in PROJECT-BRIEF.md section 8.

Revision 3 (owner decisions D12 to D14 recorded; phase 8A reviewed and trimmed, section 7.4): see sections 8.5, 9.7, 20.

Revision 2 (three refinements, no existing decision removed): (1) Merchant AI may analyze sales, revenue and payment data and prepare refund recommendations or requests, while refund and payment decisions and execution stay human plus backend only (sections 5.1, 8.3, 8.5); (2) Company AI gets early read-only reports on internal operations, AI usage, AI cost and platform performance, using platform-operational data only, before the aggregate layer (sections 9.2, 9.5, 9.7, new phase 33D); (3) phase 33A was reviewed and split into smaller testable phases 33A to 33D (section 7.4). Nothing here is implemented or tested.

Read together with: docs/01 sections 3, 12, 17 (tables), docs/02 sections 5, 14, 22 (contracts), docs/03 sections 7, 16 (security).

## 1. The three AI capabilities and how they fit

| # | Capability | Who it serves | Scope | Status |
|---|---|---|---|---|
| 1 | Professional AI infrastructure: OpenAI, Claude, Gemini behind one gateway | all AI features below | shared | PLANNED (phases 24, 25, 29, 33) |
| 2 | Merchant Autonomous AI System ("Merchant AI") | one shop's owner and staff | `shop` | PLANNED (foundation 8A, 33A, 33B, 33C; features 39A, 39B) |
| 3 | ChatDukan Company Autonomous AI System ("Company AI") | our own team | `platform` | PLANNED (foundation 8A and 33A; early read-only reports 33D; later features 53A to 53D) |

A fourth agent already exists in the design and is not new: the customer-chat AI that takes orders (brief 3.4, docs/02 section 14). It is a shop-scoped agent of kind `customer_chat` with a fixed, narrow tool list. It stays exactly as designed, but from phase 8A it is registered in the same agent, tool, budget, kill switch and audit system, so there is one governance mechanism and not two. Decision D1 in section 20 asks the owner to confirm this.

What is implemented today (corrected in revision 4 against the migrations and source): the governance foundation only. Phase 8A (migration 6) created the agent identity, tool grant, budget and kill switch tables and the tool access evaluation code (section 23). There is no model gateway, provider adapter, prompt, agent runtime loop or agent run record yet; those are phases 24, 25, 33 and 33A. Nothing described here as an agent behavior exists.

## 2. Architecture principles (apply to all three)

1. AI output is untrusted candidate data (brief section 2). It becomes an effect only through a backend tool executed in the service layer with a permission check.
2. No agent ever gets a database connection, SQL, a service key, a provider secret or a way to change its own permissions, tools, budget, autonomy level, prompt or kill switch.
3. Scope is part of every call: `shop` (with a `shop_id`) or `platform`. A call with no scope is refused.
4. Shared mechanism, separate authority: one gateway, one runtime, one tool registry mechanism, one audit format. Separate agent identities, separate tool sets, separate data access paths, separate budgets, separate kill switches.
5. Humans approve consequential actions. Some actions are forbidden for agents completely (section 7.3).
6. Build the foundation early and small (identity, registry, approvals, budgets, kill switches, audit), then add capabilities one tested phase at a time. No capability phase may ship before its safety foundation.
7. No new framework or service: the agent runtime is a small bounded loop we write ourselves on top of the gateway (section 3), jobs run in the existing pg-boss worker, data stays in the existing PostgreSQL. No vector database, no agent framework, no separate AI service, no Redis (reasons in section 17).

## 3. Part A: professional AI infrastructure (capability 1)

The existing roadmap (phases 24 to 33) is kept. It is strengthened, not redesigned. The table maps each required property to where it lives and its status.

| Required property | Where | Phase | State |
|---|---|---|---|
| OpenAI, Claude, Gemini integrations | `AIProviderAdapter` (docs/02 section 5), one folder per provider in `adapters/ai/` | 24 | planned |
| Unified abstraction and adapters | one interface, one registry, capability flags in `ai_models`, shared contract tests | 24 | planned |
| Primary and fallback routing | `ai_routes` (task, language, scope) to primary and fallback model, data not code | 24 | planned (table is new, see docs/01 section 17) |
| Model selection by task | route key is `task` (extract, match_assist, reply, transcribe, vision, assistant_reason, report); model must declare the capability (audio, vision, structured output) | 24, 29 | planned |
| Structured outputs and schema validation | adapter uses the provider's structured-output mode where it exists, otherwise JSON plus Zod; always Zod-validated; one repair retry at most; failure goes to safe fallback | 25 | planned |
| Prompt management: versioning, approval, rollback | `prompt_versions` (extended), states `draft`, `evaluating`, `approved`, `active`, `retired`; activation needs a passing evaluation run and a human approver; rollback = re-activate previous approved version, one action | 25 | planned |
| Evaluation and testing | datasets, runner, thresholds, regression gate before activation, run in CI | 29 | planned |
| Prompt injection protection | instruction hierarchy, delimiters and labels, no tools reachable from untrusted text beyond the agent's allow-list, output validation, injection cases in the evaluation set | 25, 29 | planned |
| Usage tracking, logging, monitoring, tracing | `ai_runs` row per call, Pino logs without content, metrics and alerts (docs/03 section 9), tracing later | 24, 53 | planned |
| Cost management, budgets, rate limits, kill switches | `ai_budgets`, `ai_kill_switches`, checked by the gateway before every call, per scope | 33 (tables and checks from 8A) | planned |
| Provider failure handling, retries, reliability | classify errors (docs/02 section 5), retry transient errors with backoff and jitter, one fallback call, circuit breaker per provider and model, safe fallback to humans | 24 | planned |

### 3.1 One choke point: the AI gateway

All model calls from every agent go through one function, `AiGateway.call(request)`. Nothing else may import a provider SDK (a lint rule enforces this in phase 24). The gateway does, in order:

1. Require a scope (`shop` with `shop_id`, or `platform`) and an agent identity. Refuse otherwise.
2. Check kill switches (section 14). Fail closed if the switch state cannot be read.
3. Check budget for that scope and agent kind (per call, per run, per day).
4. Resolve prompt version (must be `active` for that agent kind and scope) and route (primary, fallback) from `ai_routes`.
5. Data minimization: the caller supplies already scoped context; the gateway rejects a request whose context carries a different `shop_id` than the scope.
6. Call the adapter with timeouts. Classify errors, retry transient ones, then use the fallback once.
7. Validate output against the Zod schema.
8. Write one `ai_runs` row (provider, model, prompt version, scope, agent id, tokens, cost, latency, outcome). No raw prompt or output text unless redacted, kept 30 days (docs/01 section 12).
9. Return validated data and usage to the caller.

The gateway never runs inside a database transaction (brief rule). It does not execute tools. Tools are executed only by the agent runtime (section 7).

Default model: unchanged from the brief (provisional OpenAI until our own evaluation decides per language and task). Whether to use the Vercel AI SDK or our own thin layer under `AIProviderAdapter` stays an open item (docs/04 and brief 3.12, verify at phase 24). Recommendation: own thin layer, because the adapter surface we need is small (structured output, transcribe, describe image, usage) and a wrapper library would add a dependency between our contracts and three vendors. This is a recommendation, not a decision.

## 4. Agent identity, scopes and permissions

### 4.1 Agent identity

Every agent has a row in `ai_agents`: `id`, `scope_type` (`shop` or `platform`), `shop_id` (required for `shop`, null for `platform`, CHECK), `kind` (`customer_chat`, `merchant_assistant`, `company_assistant`; more later), `status` (`active`, `paused`, `disabled`), `autonomy_level`, `config_version`. A shop gets its agents created by the server when the feature is enabled for it. The platform agents are created by migration or admin action.

An agent run is always executed on behalf of a trigger: a customer message (customer_chat), a human user in a shop (merchant_assistant), a schedule configured by a human, or a platform admin (company_assistant). The run record stores the trigger and the human principal, if any.

### 4.2 Effective permission

The effective authority of a run is the intersection of three things, computed by the server, never by the model:

1. The agent's granted tools (`ai_tool_grants`, section 6).
2. The autonomy level of the agent (section 5).
3. The permissions of the human who triggered the run, when there is one. A staff member without `orders.read` cannot get order data through the assistant. Scheduled runs use only the agent's own grants and the read-only level unless a human with the right permission configured the schedule.

Agents cannot grant, widen or change any of these. Tables `ai_tool_grants`, `ai_agents.autonomy_level`, `ai_budgets`, `ai_kill_switches`, `prompt_versions.status` have no write grant for any role the agent runtime uses; changes come from human-authenticated API routes (permission `ai.manage` for shops, platform admin role for platform), each writing `audit_logs`. A database trigger additionally rejects changes to these tables when the transaction's `app.actor_type` is `ai`.

### 4.3 Scope separation

| Item | Shop scope | Platform scope |
|---|---|---|
| Identifier | `shop_id` from the verified membership, set as `app.shop_id` | none; `app.scope = 'platform'` |
| Database role for tools | `app_api` / `app_worker` under the existing tenant RLS (docs/03 section 4) | new role `app_platform_ai`, no grant on any tenant table, SELECT only on the `platform_agg` and `platform_ops` schemas (section 9) |
| Human principal | shop member with permissions | platform admin staff (MFA) |
| Tool set | shop tools (section 8) | platform tools (section 9) |
| Budget | per shop | one platform budget |
| Kill switch | per shop, per agent kind, global | platform scope, per agent kind, global |
| Memory | `ai_memory_items.shop_id = X` under RLS | `ai_memory_items` with `scope_type='platform'`, separate RLS policy |
| Audit | `audit_logs.shop_id = X` | `audit_logs.shop_id` null, `scope='platform'` |

Rule: a shop-scoped run can never read or write another shop's rows (existing RLS plus the gateway scope check). A platform-scoped run can never read a shop row. These are tested in the isolation suite (section 16).

## 5. Autonomy levels and risk classes

Autonomy level is a property of an agent (set by humans). Risk class is a property of a tool (set in code, reviewed in a pull request).

| Level | Name | What the agent may do |
|---|---|---|
| 0 | `read_only` | call `read` tools, produce analysis and recommendations as messages |
| 1 | `draft` | level 0 plus `draft` tools: create drafts a human must send or apply (reply drafts, product description drafts, purchase list drafts). Drafts have no external effect |
| 2 | `bounded` | level 1 plus `bounded_write` tools, only inside limits set by humans (for example: mark a conversation for follow up, pause AI on a conversation, apply a stock count suggestion below a quantity limit, add an internal note). Limits are checked in the tool executor, not in the prompt |
| 3 | `approval` | level 2 plus `sensitive` tools, but each call becomes an action proposal that a human approves before it runs (section 7.2) |

Default for every new merchant: level 1 (`draft`). Default for Company AI: level 0 from its first capability (early reports, phase 33D); level 1 drafting later (53B); levels 2 and 3 later (53C). Level 2 and 3 are opt-in by a human with `ai.manage` (shop) or the platform admin role (platform).

Risk classes of tools:

| Class | Meaning | Minimum autonomy | Human approval |
|---|---|---|---|
| `read` | reads data the run is allowed to see | 0 | no |
| `draft` | writes a draft object only | 1 | no (the human applies the draft) |
| `bounded_write` | small reversible write inside limits | 2 | no, limits enforced |
| `sensitive` | money, customers' promises, external messages at scale, price changes, anything hard to undo | 3 | always |
| `forbidden` | exists only as a documented denial; no executor | never | not possible |

### 5.1 Forbidden for agents, always

Not available at any level, in either scope, regardless of prompt, instructions or approval flags: confirm or approve a payment, mark a payment failed or refunded, or change a payment's verification level; approve, reject, execute or change the amount of a refund, or call a payment provider's refund function (an agent may only RECOMMEND a refund and, within limits, REQUEST one, section 8.5); create or change roles, permissions, tool grants, autonomy levels, budgets, kill switches, prompts or evaluation gates; read, rotate or reveal credentials or secrets; change billing, plan or subscription state; suspend or enable a shop or user; delete data or run a privacy deletion; change a shop's order mode or value limit; impersonate a user or open a support session; call arbitrary URLs; run SQL or code. These stay human-only API routes. (This extends the denial list in docs/02 section 14.)

## 6. Secure tool registry

Tools are defined in code (`backend/src/modules/ai/tools/`), one file per tool, registered at startup. A tool is not callable unless it is registered AND granted to the agent in `ai_tool_grants` AND allowed by the autonomy level AND not switched off.

Tool definition fields (all required):

| Field | Meaning |
|---|---|
| `key` | stable name, for example `shop.sales_summary` |
| `scope` | `shop` or `platform` (a tool has exactly one) |
| `risk_class` | as in section 5 |
| `input_schema`, `output_schema` | Zod, from `shared/`; unknown fields rejected; output size capped |
| `required_permission` | the existing permission key the human principal must hold (shop tools) or the platform permission |
| `limits` | for `bounded_write`: names of the limit settings it checks |
| `idempotency` | how a repeated call is detected (key derived from run id and call index) |
| `execute(ctx, input)` | calls a service-layer function only; never a repo or SQL directly; never an external API directly |

Executor rules: validate input; check kill switches; check grant, level, permission; for `sensitive` create a proposal instead of executing; run the service function inside the normal tenant transaction helper; validate output; write `ai_tool_calls` and `audit_logs`; return a size-capped result. A tool result is treated as untrusted data when fed back to the model (it can contain customer text).

`ai_tool_grants` is the only place that says which agent may use which tool. The registry in code says what exists. A CI test fails if a registered tool has no `risk_class`, no schema or no permission, and if any `forbidden` key has an executor.

## 7. Agent runtime, approvals, memory

### 7.1 Runtime core (phase 33A)

A small bounded loop in the worker:

1. A job `agent.run` (pg-boss) with `agent_id`, `trigger`, `run_id`. Singleton per conversation or per assistant thread so two turns never run in parallel.
2. Build context with scope-aware providers (section 10), then loop: gateway call, parse tool calls, execute allowed tools, append results, repeat.
3. Hard bounds per run: max steps (default 6), max tool calls (default 10), max tokens, max wall time, max cost; any bound hit ends the run with a clear status and a message to the human. A run cannot start another run.
4. Every step is recorded in `ai_agent_runs` and `ai_tool_calls`. A crash resumes or fails safely: effects are idempotent via tool idempotency keys.

### 7.2 Action proposals and approval (phase 33C)

A `sensitive` tool call, or any call when a human asked to review first, creates an `ai_action_proposals` row instead of an effect.

States: `proposed`, `approved`, `rejected`, `expired`, `executing`, `executed`, `failed`, `cancelled`. Transition table plus trigger, same pattern as the order state machine.

Rules:
1. The proposal stores the tool key, validated input, a human-readable summary generated by the BACKEND from the validated input (not free model text), the evidence ids it relied on, the run id, and an expiry (default 24 hours).
2. Who may approve: a human with the tool's `required_permission` plus `ai.approve` (shop) or `platform_ai.approve` (platform). The agent identity can never approve. The proposer and approver are different principals by construction (agent versus human).
3. On approve, the backend RE-VALIDATES at execution time (stock changed, price changed, order already cancelled, limits changed). If invalid, the proposal moves to `failed` with a reason; it never executes on stale data.
4. Execution happens once (idempotency key `proposal:{id}`), by the worker, through the same service function a human would call, with the actor recorded as `ai` plus `approved_by`.
5. Money, refund and security actions in section 5.1 are not proposable at all. Humans do them directly.
6. For a solo founder, the same person may trigger and approve. This is allowed and logged. When the team has more than one admin, financial or security-adjacent platform proposals require a second approver (decision D8).

### 7.3 What approval can never unlock

Approval cannot turn a `forbidden` action into an allowed one, cannot raise a limit, and cannot grant permissions. Those paths do not exist in the executor.

### 7.4 Review of phase 33A: split into 33A to 33D (revision 2)

Question reviewed: should 33A stay one phase for a solo founder? Finding: no. As first written it held eight deliverables (loop, tool executor, approval execution, memory store, context providers, fake-model tests, assistant thread API, approval inbox UI) in backend, web and mobile. They fail in three different ways (execution safety, human decision flow, conversation surface), two of them carry screens, and they have different first users. One phase that size would break the brief's own rule that a phase must fit one reply, and a failure inside it would block everything.

Test used for each piece: (a) can it be tested alone with fakes, (b) is the project safe if we stop right after it, (c) is there a named later phase that needs it. Result:

| Phase | Content | Parts | Depends on | Independent proof (all with a fake model, no real provider) | Needed by | Launch (proposal) |
|---|---|---|---|---|---|---|
| 33A | Runtime core: bounded loop, tool executor (checks class, level, grant, human permission, kill switch, budget, limits), `agent.run` job, run and tool-call records, audit written in the same transaction as the effect, idempotent tool calls | B only | 8A, 24, 25, 33 | loop bounds hit and end cleanly; every refusal path (no grant, level too low, missing permission, kill switch, budget) tested; audit and effect roll back together; crash and retry does not repeat an effect; scope mismatch rejected | 33B, 33C, 33D, 39A, 39B, 53B | yes |
| 33B | Assistant threads and context: thread and message API, `ShopContextProvider` and platform context provider skeletons, chat shell on web and mobile, then (last item, can slip) memory store with validator and retention | B W M | 33A | thread isolation between two shops and between users; context carries only scoped data and caps size; untrusted text is labeled; memory isolation and deletion | 39A | yes (memory part may move after launch) |
| 33C | Action proposals and approvals: proposal creation from `sensitive` tools, approve and reject API, re-validation at execution, execute once, expiry job, id-only realtime events, approval inbox on web and mobile | B W M | 33A | only a human can approve; stale data fails; double approve executes once; crash during `executing` does not duplicate; expiry works, using a fake sensitive tool | 39B, 53C | after launch, built just before 39B |
| 33D | Company AI early read-only reports (section 9.7) | B only | 33A, 8A, 17, 18, 23, 33 | `app_platform_ai` can read only the report views; numbers come from backend; no merchant business data reachable | owner at launch; 53B builds on it | yes (smallest cut candidate after 39A) |

Why not smaller: the loop and the executor cannot be separated usefully (an executor with no loop cannot be exercised end to end, a loop with no executor is unsafe). Memory stays inside 33B because it is reachable only through context and threads, but it is its own last item so it can slip without blocking 39A.

Build order is the order of the phase table in the brief. Row 33C is listed after 39A (not after 33B) because nothing before 39B needs it. Its number only says it belongs to the runtime family; it depends on 33A alone.

Mobile rule (brief 3.10) exceptions, with reasons: 33A has no screens; 33D has no screens (reports go by scheduled email and the admin API; the web screens belong to the admin panel, which is web only, phase 51 and 53B).

Dependency gap found during this review (not caused by the refinements, fixed in text): phases 26 to 28 (customer-chat AI) come before 33A in the table. They call the AI gateway (24) and the tool registry skeleton from 8A for their five allow-listed tools through a minimal in-process call, and write `ai_runs`. Phase 33A then moves the customer-chat agent onto the full executor (runs, tool-call records, audit, grants) and the conformance test is part of 33A. Until 33A, the customer-chat agent is registered (8A) but not yet fully governed by the executor. This is a known interim state, listed as an open item.

Phase 8A review (revision 3, owner asked for it before implementation). Finding: 8A as written created every governance table at once, including tables whose only consumer is a later phase, so most of its size was unused schema and its tests could not prove anything real. Decision: 8A is NOT split into two phases; instead its scope is trimmed by moving each table to the phase that first uses it. 8A keeps only what everything later depends on: `ai_agents`, `ai_tool_grants`, `ai_budgets`, `ai_kill_switches`, the minimal `private.admin_users`, role `app_platform_ai` with its schemas and the all-tables denial test, the new permission keys with the seed-sync test, the audit extensions (scope, agent run id, approver, actor type `ai`), the database rule that agents cannot write the protected tables, and the tool registry skeleton (types and CI check, no executor). Moved: `ai_agent_runs` and `ai_tool_calls` to 33A, `ai_memory_items` to 33B, `ai_action_proposals` to 33C, `ai_notes` to 39B (already: `ai_recommendations` 39A, `platform_reports` and `platform_cost_entries` 33D, `ai_routes` 24, `ai_change_proposals` 53D). Result: one migration, no UI, no model calls, about half the tables. If it still will not fit one reply when written, the fallback split is 8A (tables, role, triggers) and 8A2 (permission keys, registry skeleton, audit extensions); say so before starting.

## 8. Merchant Autonomous AI System (capability 2)

### 8.1 Purpose

A shop-scoped assistant that understands one shop and helps the owner and staff operate it. It is a separate agent from the customer-chat AI (different trigger, different tools, different audience). It never talks to customers on its own. If the owner wants a customer message sent, that is a `draft` the human sends, or a `sensitive` proposal.

### 8.2 Shop context

Built by a `ShopContextProvider` that reads only through service-layer functions under the shop transaction (RLS on): shop profile and settings (country, currency, language, order mode, limits), catalog and stock summaries, order and payment summaries, delivery summary, conversation counts and flags, rules and instructions version. Raw customer chat text and personal data are NOT included by default; the assistant gets counts, ids and anonymized aggregates. When a task needs a specific customer or conversation (for example "draft a reply to the complaint"), a `read` tool fetches only that item, requires `conversations.read`, and is audited.

Context is size-capped and structured (JSON sections with labels), not a free dump.

Payment and money data in context: all amounts come from backend functions in integer minor units with a currency code. The model never computes or invents money figures; it narrates numbers returned by tools. Payment proof images, sender names, account numbers and transaction references are NOT given to the assistant by default; it sees status, verification level, amount, method, age and mismatch flags. A human with `payments.review` may explicitly ask the assistant to look at one payment's extracted check fields, which is a separate audited `read` tool.

### 8.3 Capabilities, delivered progressively

| Stage | Autonomy | Examples | Phase |
|---|---|---|---|
| Foundation | none | agent identity, registry, runtime, threads and context, approvals, budgets, kill switch, audit, fake-model tests | 8A, 33A, 33B, 33C |
| Insights | 0 | sales, order and revenue summaries (by period, product, channel; recorded figures shown with their state, section 8.5), best sellers, slow movers, stock-out risk, payment analysis (status mix, review backlog and age, failure rate by method, reconciliation mismatches, COD cash not yet settled), refund and return rates and reasons, delivery delays, unanswered conversations, AI usage versus quota | 39A |
| Drafting | 1 | reply drafts for flagged conversations, product description and alias suggestions, restock list, daily and weekly digest drafts, instruction-box improvement suggestions (as proposals for the owner to accept), refund RECOMMENDATIONS with evidence (a stored recommendation a human reads, section 8.5), payment review hints as notes | 39A |
| Bounded actions | 2 | add internal note, flag or pause AI on a conversation, apply inventory count correction within a quantity limit, create a follow-up task, create a refund REQUEST (status `requested` only, within limits, section 8.5) | 39B |
| Approval actions | 3 | change product price or stock by larger amounts, activate or deactivate products, send a message to a customer, create a manual order (refund and payment decisions are not here: they are human-only, section 5.1) | 39B (needs 33C) |
| Customer service and sales workflow support | 1 to 3 | triage list of conversations needing the merchant, suggested answer from shop rules, suggested follow-ups to abandoned drafts (send is a proposal) | 39A (read and draft), 39B (act) |

Not in the Merchant AI at any level: anything in section 5.1.

### 8.4 Merchant controls (web and mobile)

Assistant chat and insights; autonomy level setting (needs `ai.manage`); per-tool toggles; approval inbox (needs `ai.approve`); action history from `audit_logs`; shop-level kill switch ("pause assistant", needs `ai.manage`); usage and budget view. Push notifications for pending approvals carry ids only (docs/02 section 18).

### 8.5 Revenue, payments and refunds: what the Merchant AI may and may not do (revision 2)

Principle: the AI can look at the money records, explain them and prepare a refund case. It can never decide or move money. Decisions are human, execution is the backend through the existing refund and payment flows (docs/01 section 9, docs/02 section 9).

Allowed (read, level 0): analyze sales, revenue and payment data of its own shop. Revenue is never one invented number. Tools return labeled figures computed by the backend, for example: value of accepted orders, value of delivered orders, payments `confirmed`, COD cash collected and not yet settled, refunded amount. The assistant must use those labels. Cash on delivery is not shown as confirmed money before the existing rule allows it (docs/02 section 9). Payment proof content is excluded (section 8.2).

Refund recommendation (draft, level 1, phase 39A):
1. Read tools gather evidence by id: order, payment status and verification level, delivery status, return record, refund history, shop rules (return window), and conversation flags. Message text is read only when a human triggered the run and holds `conversations.read`.
2. Tool `refund.recommend` (class `draft`) asks the backend to validate: the payment must be `confirmed`; the backend computes the maximum refundable amount (confirmed amount minus earlier refunds) and a suggested amount from shop rules. It stores one `ai_recommendations` row (kind `refund`, order and payment ids, suggested amount, reason code, evidence ids, confidence, status `open`, AI rationale text). Amounts come from the backend; the rationale is advisory text. Nothing is sent to the customer and no refund row exists yet.
3. A human sees it on the order and in the refund queue and may create the refund request themselves (human route, defined in phase 38).

Refund request (bounded write, level 2, phase 39B, only if the owner raises the level):
1. Tool `refund.request_create` (class `bounded_write`) creates a `refunds` row with status `requested` and `requested_by_type='ai'`, linked to the recommendation. It moves no money, does not touch payment status and does not notify the customer.
2. Limits checked in the executor (stored in `ai_tool_grants.limits`, set by a human with `ai.manage`): amount at most the backend maximum refundable and at most a shop-set AI request limit; at most N open AI requests per shop per day (proposed default 10); one open request per payment; the order must be in a state where a refund makes sense.
3. Why this is bounded and not a proposal: a request is a queue entry; the real financial decision is the refund approval below. Decision D12 is FINAL (revision 3): AI refund requests stay level 2 bounded writes. Three protections are mandatory and tested: (a) authorization: the tool needs the agent grant, level 2 or higher, the shop's AI refund request limit, and the triggering human's permission (a scheduled run uses only the agent's grant); (b) duplicate-request protection: idempotency key `refund_req:{payment_id}` plus a partial unique index allowing one open (`requested`) refund request per payment, and a retried or double-fired run returns the existing request instead of creating another; (c) audit: every request writes `audit_logs` (agent id, run id, recommendation id, amount, limits checked) in the same transaction as the row.

Refund approval and execution (human plus backend only, unchanged by AI):
1. Approval is the existing human route with `refunds.approve` (`POST /refunds/{id}/approve`). Approving an AI action proposal (`ai.approve`) is a different permission and never approves a refund. `approved_by` must be a human user: database check, and a trigger rejects an approval whose actor type is `ai`.
2. After approval the backend writes the outbox event; the worker, after commit, calls the payment adapter refund function where supported (or the human records a manual refund as done), with an idempotency key, never inside a database transaction, with the amount re-checked against the remaining refundable amount, and reconciled later (docs/02 sections 6, 7, 9).
3. The customer-chat AI keeps the brief 3.4 rule: it never promises a refund before the merchant approves.

Payments: the assistant may leave a hint note on a payment that is `awaiting_review` (for example "amount matches, no duplicate reference found"). It cannot change payment status or verification level. Confirming, rejecting or reviewing a payment needs `payments.review` and stays a human action; the database rule that a customer reference or screenshot alone can never confirm a payment is unchanged.

Audit: recommendations, requests, approvals and refund execution each write `audit_logs` with the agent id, run id, evidence ids and the human approver.

## 9. ChatDukan Company Autonomous AI System (capability 3)

### 9.1 Purpose and boundary

A platform-scoped assistant for our own team: support operations, SaaS operations, sales and marketing analysis, product and platform analytics, technical monitoring reports, business and financial analysis, internal task coordination. It acts only inside the admin side (`/admin/v1`, MFA, admin roles). It is not reachable by merchants.

### 9.2 Three data classes (the key privacy rule)

| Class | Examples | Company AI access |
|---|---|---|
| A. Platform-operational data about accounts | plan, subscription state, usage counts per meter, AI cost and token counts (per shop, agent kind, model, task), error and job-failure counts, queue and latency figures, integration health status, support tickets we hold, billing invoices of OUR fees | allowed, read-only, via `platform_ops` views (this is data we hold as the service operator) |
| B. Merchant business and customer data | orders, order items, customers, phone numbers, addresses, messages, voice, images, product catalogs and prices, payments between merchant and customers, shop AI instructions and rules text | NEVER. No role, view, tool or support path gives Company AI this data |
| C. Aggregated platform statistics derived from B | orders per country per week, average basket size per country, share of COD, channel mix, conversation volume | allowed only through `platform_agg` with minimum aggregation thresholds (section 9.3) |

Precision added in revision 2 for class A: it is metadata about running the service, never what the merchant sells or to whom. Per-shop class A figures are limited to: plan and subscription state, AI cost, token and usage meters, job and webhook failure counts, integration health, and our own invoices. Order counts, revenue, payment amounts, product data, customer counts and message counts per shop are class B or C and are NOT in `platform_ops`. Until the aggregation layer (53A) exists, no class A figure is grouped by country, plan tier or any attribute that describes a small group of shops: reports show platform totals, per agent kind, per model and task, and per-shop lists only for cost, usage and failure figures. From 53A on, any cross-shop grouping uses the thresholds in section 9.3.

Company AI's database role `app_platform_ai` has no privilege on any `public` tenant table or `private` table. It can only SELECT from views in two schemas. This is enforced by grants, not by prompts, and tested.

### 9.3 Privacy-protected aggregates (phase 53A)

1. Aggregates are computed by a worker job running as a restricted role into `platform_agg` tables on a schedule. Company AI never queries tenant tables, never runs ad hoc SQL, and cannot create metrics: it can only call tools that read from a fixed list of metric definitions that humans approved in code review.
2. Minimum aggregation thresholds (proposed defaults, owner and legal to confirm): a cell is published only if it covers at least 10 distinct shops AND at least 100 distinct underlying records (orders or conversations), whichever the metric uses; otherwise the cell is suppressed (value null, flag `suppressed`).
3. Re-identification safeguards: no metric may be broken down by more than two dimensions at once; dimensions are coarse (country, week, channel kind, plan tier), never shop name, city, product name, customer or free text; a dominant-shop rule suppresses a cell where one shop contributes more than 50 percent of it; suppressed cells are not recoverable by differencing, so complement cells are also suppressed when only one cell is hidden; time buckets are fixed (day, week, month) so the same query cannot be repeated with shifting windows to isolate a shop; cell values for money are bucketed or rounded.
4. Per-query audit and a rate limit on metric tools to detect probing (many nearly identical queries).
5. Metric definitions carry `min_shops`, `min_records`, `max_dimensions` in code, covered by unit tests with fixture data.
6. Whether noise addition (differential privacy) is needed is not decided; thresholds plus suppression is the starting point (decision D6).

### 9.4 Support boundary

Company AI does not read a merchant's customer chats. A support agent (human) who needs to see a shop's content must open a `support_session` with a reason and an expiry (docs/03 section 3). Default rule: Company AI does not operate inside a support session and does not summarize chat content (decision D5). It may draft replies to OUR support tickets (class A data only) and may suggest next steps from class A data.

### 9.5 Capabilities, delivered progressively

| Stage | Autonomy | Examples | Phase |
|---|---|---|---|
| Foundation | none | platform scope identity, `app_platform_ai` role, platform tool executor, platform budget and kill switch | 8A, 33A |
| Early read-only reports | 0 | scheduled and on-demand internal reports on AI usage, AI cost, AI provider health and platform performance, from class A data only (section 9.7) | 33D |
| Aggregate data layer | none | remaining `platform_ops` views, `platform_agg` job, thresholds, tests | 53A |
| Extended read-only reporting and chat | 0 | interactive chat in the admin panel on top of the 33D reports, merchant health scoring from class A data, churn-risk list from usage and billing state, plan and pricing analysis from class A and C (grouped figures only after 53A), funnel analytics | 53B |
| Drafting | 1 | support reply drafts, outbound announcement drafts, incident summaries, sales follow-up drafts, internal task drafts | 53B |
| Approved automation | 2 to 3 | create internal task, send a reminder to a merchant about our own fees (proposal), open an incident record, schedule a report; sending any message to merchants is a proposal | 53C |
| Controlled self-improvement | proposals | section 15 | 53D |

Never for Company AI: anything in section 5.1, plus reading class B data, plus moving money (we do not hold any), plus suspending or enabling a shop.

### 9.6 Controls

Admin panel screens (web only, mobile exception already agreed for the admin panel, brief 3.10): Company AI chat and reports, approval inbox, tool grants and autonomy level, budget, kill switch, run and tool-call history. Access needs platform roles with MFA. Platform AI permissions (new, separate namespace from shop permissions): `platform_ai.use`, `platform_ai.approve`, `platform_ai.manage`, `platform_ai.killswitch`. Stored with the admin roles when `private.admin_users` exists (phase 8A creates the minimal table, UI comes in phase 51).

### 9.7 Early read-only Company AI (phase 33D, revision 2)

Goal: from launch, the owner sees what the platform costs in AI, how much AI is used and how the platform performs, without opening any merchant data and before the aggregate layer exists.

1. Level 0 only. No drafting, no actions, no proposals, no memory. Agent `company_assistant` with grants only for the tools below.
2. Data: `platform_ops` views limited to what 33D needs, all class A: AI runs (task, provider, model, route used, tokens, cost estimate, latency, outcome, scope, agent kind), agent runs and bound hits, budget and kill switch state, usage meters, queue depth and oldest job age, retry and dead-letter counts, webhook event counts by status, provider fallback and error rates. Views are created in 33D (a minimal set); 53A adds the rest. The role `app_platform_ai` reads only these views.
3. Tools (class `read`, scope `platform`): `platform.ai_cost_report`, `platform.ai_usage_report`, `platform.platform_health_report`, `platform.ai_provider_report`. Fixed definitions in code, no free-form query, input limited to a period and a fixed grouping list, output size capped.
4. Costs: AI cost is an estimate from token counts times a price table, not a provider invoice (prices unverified). Decision D14 is FINAL (revision 3): hosting and vendor costs may be entered by hand into `platform_cost_entries` (month, category such as hosting, database, email, sms, domain, other; vendor; amount in minor units and currency; note; entered by). Entry and correction are human-only admin API actions (`platform_ai.manage`, audited, no agent tool can write the table); the Company AI can only read it through a `platform_ops` view. Reports show manual entries in their own section labeled "entered by hand" next to the AI estimates and never merge them into one unlabeled total. Entries can be corrected, never silently deleted (a correction keeps the old row marked superseded). Until the admin panel exists (51), entry is by the admin API only (no screen, D13). Our own subscription revenue joins after phases 47 to 50.
5. Output: a report is a backend-built table of numbers plus a narrative written by the model from those numbers. A consistency check rejects a narrative that contains a figure not present in the tool output (best effort), and then the report is delivered with the tables only. Reports are stored in `platform_reports` (12 months) and delivered by a scheduled email to the owner (email channel from phase 23) and by the admin API `GET /admin/v1/company-ai/reports`. There is no interactive chat and no web screen until the admin panel (phase 51, 53B). Decision D13 asks whether a minimal interim web page is wanted earlier (default no, because the admin panel's hardening must not be weakened).
6. Isolation: the report job runs as platform scope; it has no shop id and no path to tenant tables. Per-shop lines appear only for cost, usage and failure figures (section 9.2). The test that enumerates every table in `information_schema` and expects permission denied for `app_platform_ai` (section 21) must pass before 33D ships.
7. Budget and switches: the platform budget and platform kill switch apply; the environment emergency switch stops report generation too. A failed or blocked report is itself reported to the owner by the normal alert path, not by the AI.
8. Not in 33D: class C business statistics, grouping by country or plan, support drafting, merchant health or churn scoring (those need 53A and 53B).

## 10. Memory and context management (memory store: last item of phase 33B)

1. Context is assembled per run by scope-aware providers and discarded after the run. The model has no memory of its own between runs.
2. Persistent memory is explicit: `ai_memory_items` (`scope_type`, `shop_id`, `agent_id`, `kind`, `content`, `source`, `created_by`, `expires_at`, `deleted_at`). `kind` is one of `merchant_preference`, `business_fact`, `operating_note`. Items come from a human saying "remember this" or from an approved proposal; the agent can PROPOSE an item, it does not write it directly (`bounded_write` limited to notes in section 8.3 is a different object, `ai_notes`, not memory).
3. RLS: shop memory visible only for the same `shop_id`; platform memory only for platform scope; no table or query joins across scopes. A memory item cannot be copied between shops by any tool.
4. What memory must not contain: customer personal data, message text, payment details, credentials. A validator rejects obvious phone, email and card patterns; this is a safety net, not a guarantee.
5. The customer-chat AI keeps its existing rule: no cross-conversation memory (docs/03 section 7). Merchant AI memory is business-level only and is never injected into customer-chat prompts unless the merchant approved it as part of the instruction box (which is versioned and testable).
6. Retention and deletion: memory expires (default 12 months, renewable), is viewable and deletable by the merchant, and is deleted with the shop; included in export and deletion flows (phase 9 framework).
7. Context size caps, section ordering and labeling of untrusted text are in the context provider tests.

## 11. Shared infrastructure versus separation

| Shared | Separate |
|---|---|
| AI gateway, provider adapters, routing, prompt version mechanism, evaluation runner | agent identities, tool grants, tool sets |
| Agent runtime loop and job type | data access paths (`app_api` and `app_worker` under tenant RLS versus `app_platform_ai` on two schemas) |
| Tool registry mechanism, approval mechanism, audit format | prompts and their versions, evaluation datasets per agent kind |
| `ai_runs`, `ai_agent_runs`, `ai_tool_calls`, `ai_action_proposals`, `ai_memory_items` tables (with `scope_type`) | budgets (`ai_budgets`) and kill switches per scope |
| Cost accounting code | permissions: shop permissions versus platform AI permissions; approvers; admin versus merchant API |
| Worker, queue, observability | memory content and RLS policies |

## 12. Audit

1. Every agent run, tool call, proposal state change, approval, rejection, budget block, kill switch trigger and memory change writes an `audit_logs` row (append-only, docs/01 section 12) with `actor_type='ai'`, `actor_id=<agent id>`, `agent_run_id`, `approved_by` where relevant, the tool key, an input hash and a redacted summary, `scope`.
2. Audit rows for a shop are readable by that shop with `audit.read`; platform scope rows only by platform admins. Agents cannot read or write audit tables.
3. Writing the audit row is in the SAME transaction as the effect for tool executions. If the audit write fails, the effect is rolled back.
4. Human changes to agent configuration (autonomy, grants, budgets, kill switches, prompt activation) are audited with the human actor and the before and after values.
5. Retention at least 24 months (existing assumption).

## 13. Budgets, limits, kill switches

1. `ai_budgets`: `scope_type`, `shop_id` (null for platform), `agent_kind`, `period` (`day`, `month`), `limit_micros`, `max_run_micros`, `max_steps`. Checked by the gateway before each call and by the runtime per run. The existing plan quota logic (docs/02 section 13) still applies to customer-chat usage; whether the merchant assistant uses the same quota or its own meter is decision D3 (default: its own meter `assistant_run`, included in plans).
2. Separation: Company AI spending can never consume a merchant's quota or the reverse. Platform budget is one number set by the owner.
3. Rate limits: per agent, per scope, per human principal, per tool (phase 7 mechanism plus phase 33).
4. `ai_kill_switches`: `scope_type`, `shop_id`, `agent_kind`, `tool_key` (nullable), `state`, `reason`, `set_by`, `set_at`. Levels: global AI; scope (all shops or platform); agent kind; single shop; single tool. Any matching switch blocks. Checked in the gateway, the runtime and the tool executor. Fail closed.
5. Emergency switch independent of the database: environment setting `AI_DISABLED_SCOPES` (for example `platform` or `all`) read at startup and on a short timer, so the owner can stop AI even when the database or admin panel is unavailable (set on the hosting platform, no code change).
6. Automatic pause: cost anomaly (for example run cost above 5 times the rolling median), repeated validation failures, or a spike of denied tool calls pauses that agent and alerts the owner (thresholds tuned after measurements).
7. Who may flip what: shop owner or `ai.manage`: their own shop's switches. Platform admin with `platform_ai.killswitch`: platform scope, any shop, global.

## 14. Security threats specific to agents, and the answer

| Threat | Control |
|---|---|
| Prompt injection from customer text, product names, transcripts, documents | untrusted-data labeling; no tool is reachable from untrusted text except those in the agent's allow-list; tool inputs validated; `sensitive` effects need human approval; injection cases in evaluation sets |
| Injection via tool results (a customer message read by the assistant) | tool results are labeled untrusted; read tools return minimal fields; output of a read tool cannot add tools or raise level |
| Confused deputy: assistant used by a low-permission staff member to read more | effective permission includes the human's permissions (section 4.2) |
| Agent escalates itself (edits grants, level, budget) | no write grants plus trigger on `app.actor_type='ai'`; those routes are human-only; tested |
| Cross-shop leakage through tools, memory or caching | RLS under `app.shop_id`; gateway scope check; per-scope memory; no shared prompt cache keyed without scope; isolation tests |
| Company AI reads merchant raw data | separate DB role with no tenant grants; views only; tests connect as that role and expect permission denied on every tenant table |
| Re-identification via aggregates | section 9.3 |
| Cost attack or runaway loop | bounds per run, budgets, rate limits, auto pause, kill switches |
| Stale approval (data changed) | re-validation at execution (section 7.2) |
| Duplicate execution after retry or crash | idempotency keys on tool calls and proposals |
| Silent behavior change after a prompt or model change | prompt activation needs passing evaluation and approval; model routes changed only by admin; every run records prompt version and model |
| Provider outage | fallback model, circuit breaker, humans take over; assistants degrade to "unavailable", core commerce flow does not depend on the assistants |

## 15. Controlled self-improvement (phase 53D, design fixed now)

The system may IMPROVE only through proposals, never by changing itself.

1. What an agent may propose: prompt text edits, new evaluation cases from past failures (after redaction), route suggestions (which model for which task), glossary and alias suggestions (shop scope), insight templates. Stored as `ai_change_proposals` (kind, target, diff, evidence ids, scope) with status.
2. Pipeline: proposal, automated evaluation against the current baseline using the fixed evaluation sets, human review of the diff and the evaluation result, approval by the right human (shop owner for shop-level items such as the instruction box; platform admin for shared prompts and routes), activation as a NEW version, monitoring window, one-action rollback to the previous version.
3. Never self-modifiable: permissions, tool grants, autonomy levels, budgets, kill switches, forbidden list, safety rules, the evaluation sets and thresholds that gate promotion, audit settings. Evaluation gate sets are edited only by humans in code review.
4. No cross-shop learning from raw merchant data. Shared prompt improvements come from platform-reviewed synthetic or redacted cases, and from class C aggregates only.
5. Every version is immutable and recorded with who approved it, evaluation scores, and when it was active, so any past run can be explained.

## 16. Data model additions (summary; details in docs/01 section 17)

New tables (created in the phases shown): `ai_agents`, `ai_tool_grants`, `ai_agent_runs`, `ai_tool_calls`, `ai_action_proposals`, `ai_memory_items`, `ai_notes`, `ai_budgets`, `ai_kill_switches`, `ai_routes`, `ai_change_proposals`, `ai_recommendations` (39A), `platform_reports` (33D), `platform_cost_entries` (33D), `private.admin_users` (minimal), schemas `platform_ops` and `platform_agg`, role `app_platform_ai`. Extended: `prompt_versions` (scope, agent kind, approval and evaluation fields), `ai_runs` (agent id, run id, scope), `audit_logs` (scope, agent run id, approved by). Existing designed tables kept: `ai_providers`, `ai_models`, `ai_runs`, `prompt_versions`, `usage_records`.

## 17. Why nothing extra is added

| Tempting addition | Decision | Reason |
|---|---|---|
| Agent framework (LangChain, LangGraph and similar) | not used | our loop is about 200 lines with hard bounds; a framework adds a large dependency and hides the step and tool control we must audit |
| Vector database or embeddings | not now | no requirement yet; shop data is structured and small; product matching uses trigram and aliases (docs/01 section 7). Revisit only if evaluation shows retrieval gaps |
| Separate AI microservice | not used | same worker and same database; one more service means one more deploy and secret surface for a solo founder |
| Redis for budgets and rate limits | not now | counters live in PostgreSQL rollups; doc 03 section 12 already says Redis only if measurements justify |
| MCP servers for tools | not now | tools are internal service functions; exposing them over a protocol would add an external entry point. Revisit after launch if merchants need to connect their own AI clients |
| Model fine-tuning | not now | no data rights or evaluation yet |
| Separate database for Company AI | not now | a restricted role plus restricted schemas gives the isolation inside the existing database; a separate database becomes a decision if legal review demands it |

## 18. Web, mobile and backend contracts

1. One backend, same schemas in `shared/` (Zod single source of truth): `AgentKind`, `AutonomyLevel`, `RiskClass`, `ToolCallSummary`, `ActionProposal`, `ProposalDecision`, `AssistantMessage`, `Insight`, `AiBudgetView`, `KillSwitchState`. Typed client functions and TanStack hooks live in `shared/`.
2. Merchant routes (all under `/v1/shops/{shopId}/assistant`, permission in brackets, proposed): `POST /threads`, `POST /threads/{id}/messages` (`ai.use`, new permission), `GET /insights` (`ai.use`), `GET /proposals`, `POST /proposals/{id}/approve` and `/reject` (`ai.approve`, new), `GET/PUT /settings` autonomy level and tool toggles (`ai.manage`), `POST /pause` and `/resume` (`ai.manage`), `GET /usage` (`billing.read` or `ai.manage`). `Idempotency-Key` required on message and approval POSTs.
3. Company routes (`/admin/v1/company-ai`, platform admin, MFA): same shapes with platform permissions.
4. Mobile: assistant chat, insights, approval inbox with push (ids only), pause button, status of autonomy level. Web: all of it plus tool toggles, history, audit view. Admin panel screens are web only (agreed exception).
5. Realtime: `proposal.created` and `proposal.updated` events by id only (docs/02 section 15).
6. Error codes added: `ai_unavailable`, `ai_paused`, `ai_budget_exhausted`, `proposal_expired`, `proposal_invalid`, `tool_not_allowed`.
7. Core flows (orders, payments, delivery) never depend on Merchant AI or Company AI being up.
8. Added in revision 2: merchant `GET /v1/shops/{shopId}/assistant/recommendations` and `POST .../recommendations/{id}/dismiss` (`ai.use`; refund recommendations additionally need `refunds.approve` or `payments.read` to be visible, so staff without money permissions do not see them); no merchant route lets the assistant approve a refund (the existing `POST /refunds/{id}/approve` stays human). Company `GET /admin/v1/company-ai/reports` (phase 33D, `platform_ai.use`).
9. Web and mobile for the new items: recommendations list and refund recommendation card on the order and in the refund queue (39A, web and mobile); the early Company AI reports have no screen until the admin panel (33D mobile exception: no screens; web screens in 51 and 53B).

## 19. Phase plan changes (full table in PROJECT-BRIEF.md section 8)

No existing phase is removed or renumbered. The 64 planned phases (0 to 63, plus 64 and later for countries) keep their numbers. Additions use a letter suffix, the same way phase 4 was split into 4A and 4B. Reason for suffixes: renumbering would break every reference in the brief, docs and change reports and the owner's habit of saying "next".

Existing phases that change (text only, scope grows a little):

| Phase | Change |
|---|---|
| 6 Audit, secrets | audit schema includes `scope`, `agent_run_id`, `approved_by`, actor type `ai` |
| 7 Rate limiting | limits per agent, per scope, per human principal |
| 8 Isolation suite | adds agent cases: forged scope, forged agent id, `app_platform_ai` denied on every tenant table, memory isolation |
| 9 Privacy | export and deletion cover `ai_memory_items`, `ai_notes`, agent runs |
| 11 Settings | merchant autonomy level and assistant toggles reserved (UI in 39A) |
| 18 Job queue | job type `agent.run`, singleton per thread, per-scope concurrency |
| 24 AI provider layer | adds the AI gateway, scope and agent identity on every call, `ai_routes`, circuit breaker, lint rule that only the gateway imports provider SDKs |
| 25 Prompts | adds scope and agent kind, approval and rollback states, evaluation gate before activation |
| 29 Evaluation | adds agent cases: tool misuse, injection through tool results, cross-scope requests, approval bypass, aggregate probing; thresholds still fixed when the first dataset exists |
| 33 Limits and kill switch | adds per-scope budgets, scope-separated kill switches, emergency environment switch, automatic pause |
| 38 Refunds and returns | refund requests can have `requested_by_type='ai'`; `approved_by` must be a human (check and trigger); refund execution stays backend only (section 8.5) |
| 47 Plans and usage | meter `assistant_run` (if D3 default is accepted) |
| 51, 52 Admin panel | platform AI screens: approval inbox, kill switches, budgets, run history; `admin_users` roles get `platform_ai.*` |
| 53 Observability | metrics and alerts per scope and agent kind (docs/03 section 9) |
| 54 Feature flags | `ai.merchant_assistant.enabled` (per shop), `ai.company_assistant.enabled` (global) |
| 55 Load and security review | agent red-team checklist added |
| 56 Backups and runbooks | runbooks: AI runaway cost, suspected cross-scope leak by an agent, bad prompt activation rollback |

New phases (eleven in total after revision 2; 33B, 33C and 33D come from the split and the early Company AI refinement):

| Phase | Name | Parts | Why it is needed | Launch? (proposal) |
|---|---|---|---|---|
| 8A | AI governance foundation: agent identities, tool registry skeleton, grants, autonomy levels, action proposals and transition rules, budgets and kill switch tables, platform role `app_platform_ai`, minimal `admin_users`, audit extensions | B (+ shared schemas) | every later AI phase depends on it; retrofitting scope and grants later means rewriting AI tables and policies. Needs 6 (audit) and 8 (isolation suite). No model calls, no UI | yes |
| 33A | Agent runtime core: bounded loop, tool executor, run and tool-call records, audit in the same transaction, customer-chat agent moved onto the executor (section 7.4) | B | one safe execution path for every agent. Needs 8A, 24, 25, 33 | yes |
| 33B | Assistant threads, context providers, chat shell, then memory store | B W M | the conversation surface and scoped context for 39A. Needs 33A | yes (memory part may slip) |
| 33D | Company AI early read-only reports: AI usage, AI cost, AI provider health, platform performance (class A only), scheduled email and admin API | B | owner sees cost and performance from launch without merchant data. Needs 33A, 8A, 17, 18, 23, 33 | yes (smallest cut candidate after 39A) |
| 39A | Merchant AI: read-only insights (sales, revenue, payments, refund rates) and drafting including refund recommendations (levels 0 and 1) | B W M | first useful merchant capability; needs real orders, payments, refunds, delivery (34 to 39) to analyze | yes (proposal) |
| 33C | Action proposals and approvals (listed after 39A: first needed by 39B) | B W M | human approval path for `sensitive` tools. Needs 33A only | after launch, built just before 39B |
| 39B | Merchant AI: bounded actions including refund requests, and approval-required actions (levels 2 and 3) | B W M | adds effects only after 39A proved useful and the evaluation sets cover actions. Needs 33C | after launch (proposal) |
| 53A | Platform data layer: remaining `platform_ops` views, `platform_agg` job, aggregation thresholds and tests | B | Company AI needs class C data and grouped figures through a safe path; also useful for admin analytics without AI | after launch (proposal) |
| 53B | Company AI: interactive chat, extended reporting and drafting (levels 0 and 1) in the admin panel; builds on 33D | B W | web only (admin panel exception) | after launch (proposal) |
| 53C | Company AI: approved automation (levels 2 and 3) | B W | tasks, reminders, incident records, all sending as proposals | after launch |
| 53D | Controlled self-improvement for both systems | B W | section 15; needs evaluation maturity from 29 | after launch |

No existing numbered phase was removed or renumbered by either revision. Each new phase fits the rule that a phase is delivered whole; 8A and 33B may still need a split when written (brief rule 6, say so before starting).

Why 8A and not later: the schema and policy work (agent, tool, proposal, budget, kill switch tables, the restricted platform role) is cheap now and expensive after AI features and their data exist. Why this launch proposal: the foundation (8A, 33A, 33B) is needed to build even the customer-chat AI under one governance system; 39A is the smallest visible merchant benefit; 33D is small, uses data we already store and gives cost control at launch; everything else adds risk and work before the first paying customer.

Solo founder effort control: 8A has no UI and no model; 33A and 33D have no screens; 33B and 39A carry the screens. If time forces a cut, cut in this order: memory inside 33B, then 39A, then 33D. The foundation (8A, 33A) stays.

## 20. Decisions for the owner (each has a default used until you answer)

| # | Decision | Default |
|---|---|---|
| D1 | Customer-chat AI becomes a registered agent kind under the same governance (section 1) | yes |
| D2 | Phase additions and suffix numbering (section 19) | accepted |
| D3 | Merchant assistant usage: own meter `assistant_run` inside plans, or shared AI quota | own meter |
| D4 | Default autonomy for new merchants: level 1 (draft) | level 1 |
| D5 | Company AI never summarizes merchant chat content, even inside a support session | yes, never |
| D6 | Aggregation thresholds: 10 shops and 100 records, dominant-shop 50 percent, max 2 dimensions; noise (differential privacy) not used at first. Needs owner and legal review | as stated |
| D7 | Which new phases are before launch (section 19 proposal) | 8A, 33A, 33B, 33D, 39A before launch; 33C, 39B, 53A to 53D after |
| D8 | Platform second approver for financial or security-adjacent proposals once the team has more than one admin | yes, when team above one |
| D9 | New permission keys `ai.use`, `ai.approve` (shop) and `platform_ai.*` (platform) added in 8A with the seed-sync test updated | yes |
| D10 | Emergency environment kill switch `AI_DISABLED_SCOPES` | yes |
| D11 | Own thin AI layer instead of the Vercel AI SDK (verify at phase 24) | own layer |
| D12 | DECIDED (owner, revision 3): Refund REQUEST creation by Merchant AI stays a level 2 bounded write inside limits; only a human approves; only the backend executes; authorization, duplicate-request protection and audit are mandatory (section 8.5) | bounded write inside limits |
| D13 | DECIDED (owner, revision 3): no interim Company AI web page; email and admin API only until the admin panel | no |
| D14 | DECIDED (owner, revision 3): optional manual entry of hosting and vendor costs so company reports show a fuller cost picture (table `platform_cost_entries`, phase 33D, human-only entry, section 9.7 item 4) | yes |

## 21. Testing requirements added by this design

1. Gateway: no call without scope; budget block; kill switch block (each level); fail closed when switch store is unreadable; fallback once; circuit breaker; Zod rejection; scope mismatch rejected.
2. Registry: every tool has class, schemas, permission; forbidden keys have no executor; ungranted tool refused; level too low refused.
3. Permissions: effective permission is the intersection; low-permission human cannot read through the assistant; agent cannot write grants, level, budget, switch, prompt status (database trigger and no grant).
4. Approvals: only humans approve; stale data fails re-validation; expiry; double approve executes once; crash during `executing` does not duplicate the effect.
5. Isolation: two shops, assistants, memory and runs never cross; `app_platform_ai` is denied on every tenant and private table (test enumerates `information_schema` so new tables are covered automatically); platform memory and shop memory separate.
6. Aggregates: thresholds, dominant-shop rule, complement suppression, differencing probe with fixture data.
7. Evaluation (phase 29 and later): injection through customer text and through tool results, requests to bypass approval, requests for other shops' data, requests for forbidden actions; promotion blocked when any hard case fails.
8. Cost: loop bound hit, runaway cost auto pause, budget per scope independent.

9. Refunds and payments (phases 38, 39A, 39B): the assistant has no code path to approve or reject a refund, call a provider refund function, change payment status or verification level (executor test enumerates tools; forbidden keys have no executor); a refund row with `requested_by_type='ai'` cannot be approved by an `ai` actor (check and trigger test); `ai.approve` alone cannot approve a refund; AI request limits (amount, daily count, one open request per payment) enforced in the executor; recommendation amounts equal backend-computed values; money figures in AI text match tool output; payment proof content is absent from the assistant context; refund execution after human approval runs once under retry and crash.
10. Early Company AI (phase 33D): `app_platform_ai` is denied on every tenant and private table and can read only the report views; report tools accept only fixed periods and groupings; per-shop lines contain only cost, usage and failure figures; no country or plan grouping before 53A; narrative with an unknown figure is rejected; kill switch, environment switch and platform budget stop report generation.
11. Split phases: each of 33A, 33B, 33C, 33D has its own acceptance test list in section 7.4 and must pass with a fake model before the next one starts; customer-chat conformance to the executor is tested in 33A.

None of these exist yet. All are planned for the phases in section 19.

## 22. Not verified

Everything in this document is design. In particular not verified: provider model names, structured output features, prices and rate limits, data processing terms and country availability, whether the chosen thresholds meet any legal standard, Postgres grants and trigger behavior for the new role and schemas on hosted Supabase (to be tested in 8A like the 4B migrations were meant to be), and the effort estimates.

Added in revision 2: not verified that refund provider functions exist for the gateways chosen in phase 37 (so manual refund recording is also designed); the proposed AI request limits (10 per day) are placeholders; the AI cost figures use a price table that does not exist yet and must be verified; the effect of the 33A to 33D split on effort is a judgment, not a measurement; none of the new phases, tables, tools or checks exist or have been run.

## 23. Phase 8A as built (written, not run)

1. Delivered as docs/01 section 20 describes: the four governance tables, `private.admin_users`, the role `app_platform_ai`, the permissions `ai.use` and `ai.approve`, the human-only guards, `private.ai_is_blocked`. One migration, no model calls, no routes, no screens. It fit one reply, so the fallback split (8A and 8A2) was not used.
2. Tool registry skeleton in `backend/src/modules/ai/tools`: the `ToolDefinition` type, `ToolRegistry` with validation (dotted key, strict input schema, permission of the right scope, limits only on `bounded_write`, idempotency rule, forbidden keys refused), the empty real registry, and `evaluateToolAccess`, a pure function that computes the effective authority of a call exactly as section 4.2 says (forbidden, registered, scope, agent active, kill switch, grant, principal, autonomy, human permission; sensitive becomes "propose"). No executor yet (33A). The forbidden list of section 5.1 is `FORBIDDEN_TOOL_KEYS` in `shared/src/ai.ts`.
3. Kill switches: `isAiBlocked` (fail closed, environment first) and the environment switch `AI_DISABLED_SCOPES` (`all`, `shops`, `platform`). Deviation from section 13 item 5: the value is read when the process starts, not on a timer; changing it on the host restarts the service.
4. Transaction runner: new `inAgentTx`, and every transaction now sets `app.actor_type`.
5. The agent cases the isolation suite owes (docs/05 section 21): forged scope and forged agent id are tested in `ai_governance.sql` (grant naming another shop's agent, platform rows invisible, platform tool on a shop agent in `evaluateToolAccess`), and `app_platform_ai` denial on every table is active. Memory isolation waits for `ai_memory_items` (33B).
6. Not built (belongs to later phases): human routes to manage agents (`ai.manage`), creating shop agents when the feature is enabled, budget enforcement, automatic pause job, run and tool-call tables, the executor, the Company AI views.

## 24. Phase 9 as built: AI data in export and deletion (written, not run)

The personal data map lists `ai_runs`, `ai_agent_runs`, `ai_tool_calls`, `ai_memory_items`, `ai_notes`, `ai_action_proposals` and `ai_recommendations` as customer-data holders with their phase, erase rule and retention rule (docs/01 section 21 item 6, `backend/src/modules/privacy/data-map.ts`). A CI test makes each of them move into the real map with a registered handler the day its table is created. Assistant memory expires by the merchant's `ai_memory_days` (default 365). Agents can never request, run or change an export, deletion or retention setting: the database refuses any actor but a person or a job, and no tool exists for it (`privacy.run_deletion` is on the forbidden list).

## 25. Owner decisions, revision 4 (execution rules, phase order, logistics exception agent)

1. Three layers stay separate: (A) the agent runtime (reasoning, structured decisions, tool choice, bounded execution), (B) workflow orchestration (task lifecycle, events, dependencies, scheduling, retries, timeouts, recovery, controlled hand-offs), (C) business services (orders, inventory, payments, logistics, merchant policy). No central autonomous orchestrator agent exists. Agents reach business services only through validated tools.
2. Build order: 24, 25, 33, then 33A (shared runtime), then 26, 27, 28 (they run on the runtime and are not given a runtime of their own), then 29 to 31, then 32 before 36. Phase numbers are identifiers, not the build order.
3. Phase 33 and 33D: the AI price table and the cost estimate are built once, in 33. 33D keeps everything that is its own (platform views, `platform_cost_entries`, `platform_reports`, scheduled email, admin API, the four read tools) and reuses 33's cost figures. Nothing unique to 33D was removed. 33C is unchanged.
4. Coordination between agents uses typed events and task contracts stored in the database: task owner, agent identity, explicit states, retry and timeout policy, duplicate event protection, audit. No free-text agent to agent messages carry business operations. A guard refuses circular delegation and uncontrolled task creation (depth and count limits per root task). Built in 33A with the existing queue (17, 18); no new coordination infrastructure.
5. Added safeguards and where they live: merchant edit feedback (accept, edit, reject, override of AI drafts, metadata only) with 28, 30 and 33C; shadow replay (saved inputs against another prompt or model, all side-effecting tools disabled, no order, payment or booking can result) with 29; limits per conversation, per IP, per shop and per agent run with 21 and 33; execution observability and safe task recovery (a resumed task never repeats a completed non-idempotent call) with 33A; integration health and signature checks with 17.
6. Not changed: long-term memory stays exactly as phase 33B defines it; 53A to 53D, channels 59 to 63 and further country packs stay postponed with their records intact.
7. Logistics Exception Agent (phase 40B). Agent kind `logistics_exception`, shop scope. It exists only for exceptions: an ambiguous address, an unusual delay, repeated failures, conflicting tracking, a complex recovery. Routine work (comparing providers, quoting, selecting, booking, tracking, retries, applying policy and limits) is done by backend services with fixed rules (phase 40A). Tools (all through the executor): read the delivery context; recommend an action; draft an address question to the customer; ask the backend to re-select a provider after a failure (the backend applies policy, limits, approval and idempotency; the agent cannot override them). It may recommend, or perform actions explicitly granted to it; it cannot change the delivery policy, raise a limit, book outside policy, move money or contact a provider directly. Starting autonomy: level 1 (recommend and draft); level 2 only for named tools after evidence. Provider text, tracking notes and webhook payloads are untrusted. Needs 33A, 33C, 40 and migration work: `ai_agents.kind`, `ai_budgets.agent_kind` and `ai_tool_grants.agent_kind` allow only three kinds today (migration 6), so the new kind needs a forward migration, the seed-sync test and the TypeScript kind list updated together. Not built.
