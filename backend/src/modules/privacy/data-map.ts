/**
 * The personal data map (docs/03 section 8, brief 3.11). EVERY table must say whether it holds personal data, who the
 * data is about, how it is exported, how it is erased and how long it lives. A test (data-map.guard.test.ts) fails when
 * a table is added to the isolation registry without an entry here, so a later phase cannot ship a new table without
 * answering these questions. Tables that do not exist yet but will hold personal data are listed in PLANNED with the
 * phase that creates them, including the AI tables (docs/05 sections 8 and 10).
 */

export type Subject = "customer" | "member" | "user" | "shop" | "none";

export type EraseRule =
  /** Nothing personal in the table. */
  | "not_personal"
  /** Deleted together with the shop (shop closure, docs/01 section 12). */
  | "shop_cascade"
  /** A registered handler (handlers.ts) erases or anonymizes the customer's rows. */
  | "handler"
  /** Kept on purpose as proof (consent, request history). Identifiers become meaningless once the customer is anonymized. Legal review pending. */
  | "kept_as_proof"
  /** Follows the person's account closure flow (not built yet). */
  | "user_account_flow";

export type RetentionRule =
  | { kind: "permanent" }
  | { kind: "while_shop_exists" }
  /** Follows a merchant setting in shop_privacy_settings. */
  | { kind: "setting"; key: "retention_chat_days" | "retention_media_days" | "ai_memory_days" }
  | { kind: "fixed_days"; days: number }
  | { kind: "years"; years: number; note: string };

export interface DataMapEntry {
  table: string;
  subject: Subject;
  /** Columns that can identify or describe a person. Empty when none. */
  personal: readonly string[];
  /** Id of the handler that exports and erases this table's customer rows (erase "handler"), or that exports it (consent). */
  handlerId?: string;
  erase: EraseRule;
  retention: RetentionRule;
  note: string;
}

const ref = (table: string): DataMapEntry => ({
  table,
  subject: "none",
  personal: [],
  erase: "not_personal",
  retention: { kind: "permanent" },
  note: "Public reference data, the same for everyone.",
});

export const DATA_MAP: readonly DataMapEntry[] = [
  ref("public.countries"),
  ref("public.plans"),
  { table: "public.usage_topups", subject: "shop", personal: [], erase: "shop_cascade", retention: { kind: "while_shop_exists" }, note: "Prepaid extra units of the shop (phase 241)." },
  { table: "public.subscription_payment_claims", subject: "shop", personal: ["submitted_by", "decided_by"], erase: "shop_cascade", retention: { kind: "while_shop_exists" }, note: "Fee payments the owner reports: transaction id and amount, no account numbers (phase 238)." },
  { table: "public.subscriptions", subject: "shop", personal: [], erase: "shop_cascade", retention: { kind: "while_shop_exists" }, note: "Which plan the shop has and until when. No customer data." },
  { table: "public.shop_limit_overrides", subject: "shop", personal: [], erase: "shop_cascade", retention: { kind: "while_shop_exists" }, note: "Our exceptions to a plan for one shop." },
  { table: "public.usage_records", subject: "shop", personal: [], erase: "shop_cascade", retention: { kind: "while_shop_exists" }, note: "Counted use of metered features. Numbers and keys only." },
  { table: "public.usage_rollups", subject: "shop", personal: [], erase: "shop_cascade", retention: { kind: "while_shop_exists" }, note: "Use per period. Numbers only." },
  ref("public.currencies"),
  ref("public.languages"),
  ref("public.permissions"),
  ref("public.catalog_units"),
  ref("public.catalog_categories"),
  ref("public.catalog_attribute_defs"),
  ref("public.couriers"),
  ref("public.courier_provider_settings"),
  ref("public.courier_serviceability"),
  ref("public.courier_rate_cards"),
  {
    table: "public.profiles",
    subject: "user",
    personal: ["display_name", "locale", "user_id"],
    erase: "user_account_flow",
    retention: { kind: "permanent" },
    note: "The signed-in person's own profile. Erased IN PLACE by the account deletion flow (name and language removed, account disabled, `erased_at` set; phases 159 to 161): the row stays so that orders, payments, refunds and deliveries keep a valid link and name nobody.",
  },
  {
    table: "public.shops",
    subject: "shop",
    personal: ["name"],
    erase: "shop_cascade",
    retention: { kind: "while_shop_exists" },
    note: "Business data. A closed shop follows the deletion countdown (docs/01 section 12).",
  },
  { table: "public.roles", subject: "none", personal: [], erase: "shop_cascade", retention: { kind: "while_shop_exists" }, note: "Role definitions, no personal data." },
  { table: "public.role_permissions", subject: "none", personal: [], erase: "not_personal", retention: { kind: "permanent" }, note: "Role to permission links." },
  {
    table: "public.memberships",
    subject: "member",
    personal: ["user_id"],
    erase: "shop_cascade",
    retention: { kind: "while_shop_exists" },
    note: "Who works in the shop. A member removed from a shop loses the row (team phase).",
  },
  {
    table: "public.audit_logs",
    subject: "member",
    personal: ["actor_id", "ip", "user_agent", "before", "after"],
    erase: "kept_as_proof",
    retention: { kind: "years", years: 2, note: "at least 24 months (docs/03 section 8). Append-only; expiry by a reviewed maintenance path, not built." },
    note: "Security record. Values are redacted before storage. IP and user agent are not returned by the API.",
  },
  {
    table: "public.integration_accounts",
    subject: "shop",
    personal: ["external_account_id"],
    erase: "shop_cascade",
    retention: { kind: "while_shop_exists" },
    note: "A business account identifier at a provider (for example a WhatsApp business number), not a customer.",
  },
  {
    table: "private.integration_credentials",
    subject: "shop",
    personal: [],
    erase: "shop_cascade",
    retention: { kind: "while_shop_exists" },
    note: "Encrypted provider secrets. Revoking wipes them at once (docs/03 section 18).",
  },
  { table: "public.ai_agents", subject: "none", personal: [], erase: "shop_cascade", retention: { kind: "while_shop_exists" }, note: "Agent configuration." },
  { table: "public.ai_tool_grants", subject: "none", personal: [], erase: "shop_cascade", retention: { kind: "while_shop_exists" }, note: "Tool permissions of an agent." },
  { table: "public.ai_budgets", subject: "none", personal: [], erase: "shop_cascade", retention: { kind: "while_shop_exists" }, note: "AI spending limits." },
  { table: "public.ai_kill_switches", subject: "none", personal: ["reason"], erase: "shop_cascade", retention: { kind: "while_shop_exists" }, note: "Free text reason written by staff; no customer data expected." },
  // Phase 24B: the AI gateway. The run row holds codes and numbers only (no prompt, no answer, no provider text), so it is not personal data.
  { table: "public.ai_providers", subject: "none", personal: [], erase: "not_personal", retention: { kind: "permanent" }, note: "Which AI providers exist and whether each is on. Platform data." },
  { table: "public.ai_models", subject: "none", personal: [], erase: "not_personal", retention: { kind: "permanent" }, note: "Model names, capabilities and prices. Platform data." },
  { table: "public.ai_routes", subject: "none", personal: [], erase: "not_personal", retention: { kind: "permanent" }, note: "Which model answers which kind of task, with its fallback. Platform data." },
  { table: "public.ai_runs", subject: "none", personal: [], erase: "shop_cascade", retention: { kind: "while_shop_exists" }, note: "One row per AI call: tokens, cost, route, outcome code. No prompt or answer text. The conversation id (phase 33-2B-1) is a plain id with no foreign key: erasing a customer deletes the conversation, the cost row stays. A purge after 12 months comes with the cost reports (phase 33)." },
  // Phase 33A-1: the agent runtime records. Codes, numbers and ids; the tool input is stored only as a hash and a redacted copy made by code.
  { table: "public.ai_agent_runs", subject: "none", personal: [], erase: "shop_cascade", retention: { kind: "while_shop_exists" }, note: "One row per run of an agent: trigger id, counters, cost, end reason. No prompt or answer text. A purge after 12 months comes with the cost reports (phase 33)." },
  { table: "public.ai_assistant_threads", subject: "member", personal: ["title"], erase: "user_account_flow", retention: { kind: "while_shop_exists" }, note: "One conversation of one team member with the shop assistant, private to that member. The title can describe what they asked. The owner may delete a thread (its messages go with it). Deleted with the shop; the account closure flow (not built) must remove the member's threads." },
  { table: "public.ai_assistant_messages", subject: "member", personal: ["text"], erase: "user_account_flow", retention: { kind: "while_shop_exists" }, note: "What a team member asked the shop assistant and what it answered. Text only, append only; goes with its thread or the shop. The text can name customers or quote shop figures: it is shown only to the owner of the thread." },
  { table: "public.ai_tool_calls", subject: "none", personal: [], erase: "shop_cascade", retention: { kind: "while_shop_exists" }, note: "One row per tool call: tool key, risk class, input hash, a redacted copy of the input made by code (no free customer text), outcome. Append only." },
  // Phase 25A: prompt versions. The text is written by us (shared rows) or by the merchant (shop rows, for example the instruction box); no customer data is expected in it.
  { table: "public.prompt_versions", subject: "shop", personal: ["content"], erase: "shop_cascade", retention: { kind: "while_shop_exists" }, note: "Versions of AI prompts with their state. Shared rows (no shop) are platform data. Shop rows hold text the merchant wrote; no customer data expected." },
  { table: "public.ai_memory_items", subject: "shop", personal: [], erase: "shop_cascade", retention: { kind: "while_shop_exists" }, note: "Short business facts a person told the shop assistant to remember (docs/05 section 10). Customer data, message text, payment details and credentials must not be in it: the API and the database refuse the obvious cases (an email, a long number, a key). Hard deleted by the merchant; expires after 12 months unless renewed; an item expired for over 90 days is deleted when the merchant next adds one. Deleted with the shop." },
  // Phase 99: orders. The snapshots of the customer and the address are the personal part; they are blanked on an erasure request and the financial facts stay (accounting law, legal check).
  { table: "public.orders", subject: "customer", personal: ["customer_snapshot", "shipping_address"], handlerId: "orders", erase: "handler", retention: { kind: "years", years: 7, note: "accounting law, legal check" }, note: "One order per row. The customer snapshot and the address are blanked on an erasure request; amounts, status and dates stay as the financial record." },
  { table: "public.order_items", subject: "none", personal: [], erase: "shop_cascade", retention: { kind: "years", years: 7, note: "accounting law, legal check" }, note: "Lines of an order: product name, SKU and price at order time. No customer data." },
  { table: "public.order_events", subject: "none", personal: ["reason"], erase: "shop_cascade", retention: { kind: "years", years: 7, note: "accounting law, legal check" }, note: "Append only history of status changes with who and why. The reason is a short merchant text, no customer data expected." },
  // Phase 104: payments. Financial records, kept 7 years like the order; nothing here names the customer. The customer's proof picture is a chat media file.
  { table: "public.cf_api_keys", subject: "shop", personal: [], erase: "shop_cascade", retention: { kind: "while_shop_exists" }, note: "API keys of a shop: a label and a hash, never the key (phase 282)." },
  { table: "public.cf_statement_lines", subject: "shop", personal: ["reference"], erase: "shop_cascade", retention: { kind: "while_shop_exists" }, note: "Date, amount and a short bank reference from a statement the shop imports (phase 281)." },
  { table: "public.cf_number_series", subject: "shop", personal: [], erase: "shop_cascade", retention: { kind: "while_shop_exists" }, note: "Last invoice and receipt number of a shop (phase 280)." },
  { table: "public.cf_invoices", subject: "shop", personal: ["customer_name"], erase: "shop_cascade", retention: { kind: "while_shop_exists" }, note: "Invoices the shop writes itself. Single erasure and tax retention are open items (phase 280)." },
  { table: "public.cf_invoice_lines", subject: "shop", personal: [], erase: "shop_cascade", retention: { kind: "while_shop_exists" }, note: "What was sold on an invoice: item text, quantity, price (phase 280)." },
  { table: "public.cf_accounts", subject: "shop", personal: [], erase: "shop_cascade", retention: { kind: "while_shop_exists" }, note: "Names of the shop's cash, bank and wallet accounts; no account numbers (phase 278)." },
  { table: "public.cf_parties", subject: "shop", personal: ["name"], erase: "shop_cascade", retention: { kind: "while_shop_exists" }, note: "Supplier names the shop keeps; a name may be a person. Single erasure is an open item (phase 278)." },
  { table: "public.cf_expenses", subject: "shop", personal: [], erase: "shop_cascade", retention: { kind: "while_shop_exists" }, note: "Expense amounts and categories, no free text (phase 278). Retention needs a legal check." },
  { table: "public.cf_journals", subject: "shop", personal: [], erase: "shop_cascade", retention: { kind: "while_shop_exists" }, note: "CashFlow ledger journals: source id, kind, currency and time only, nothing about a person (phase 275). Retention needs a legal check." },
  { table: "public.cf_entries", subject: "shop", personal: [], erase: "shop_cascade", retention: { kind: "while_shop_exists" }, note: "CashFlow ledger lines: account kind, side and amount only (phase 275)." },
  { table: "public.payments", subject: "customer", personal: ["reference_claimed", "proof_media_id"], handlerId: "payments", erase: "kept_as_proof", retention: { kind: "years", years: 7, note: "accounting law, legal check" }, note: "One row per payment of an order: amount, method, status, level of proof, the transaction id the customer quoted (letters and digits only, a table check). Kept as the financial record and exported with the customer's data. The customer's picture of the proof is a chat media file: it is removed with the customer's media and the link is then cut; the media retention job does not know about payments yet (open question, brief item 425)." },
  { table: "public.payment_events", subject: "none", personal: ["reason"], erase: "shop_cascade", retention: { kind: "years", years: 7, note: "accounting law, legal check" }, note: "Append only history of payment status changes with who and why. The reason is a short merchant or system text, no customer data expected." },
  // Phase 111: refunds and returns. Financial records, kept 7 years like the payment; reason codes only, no free text, nothing names the customer.
  { table: "public.refunds", subject: "customer", personal: [], handlerId: "refunds", erase: "kept_as_proof", retention: { kind: "years", years: 7, note: "accounting law, legal check" }, note: "One row per refund of a payment: amount, mode (manual or provider), status, reason code, who requested and who decided. No name, address or free text (the only text is a short merchant reason for a rejection or a failure). Kept as the financial record and exported with the customer's data." },
  { table: "public.refund_events", subject: "none", personal: ["reason"], erase: "shop_cascade", retention: { kind: "years", years: 7, note: "accounting law, legal check" }, note: "Append only history of refund status changes with who and why. The reason is a short merchant or system text, no customer data expected." },
  { table: "public.returns", subject: "customer", personal: [], handlerId: "refunds", erase: "kept_as_proof", retention: { kind: "years", years: 7, note: "kept with the refund it may lead to, legal check" }, note: "One row per return of goods: status, reason code, outcome code, who requested and who decided. No free text. Kept with the order and exported with the customer's data." },
  { table: "public.return_items", subject: "none", personal: [], erase: "shop_cascade", retention: { kind: "years", years: 7, note: "kept with the return" }, note: "Which order lines and how many came back. Append only. Holds ids and numbers only." },
  { table: "public.return_events", subject: "none", personal: ["reason"], erase: "shop_cascade", retention: { kind: "years", years: 7, note: "kept with the return" }, note: "Append only history of return status changes with who and why. The reason is a short merchant or system text, no customer data expected." },
  // Phase 123 (old name 39A part 3): refund recommendations. Written only by a database function in an AI run; ids, amounts computed by the database, a reason code and a short advisory text of the model that may mention the customer.
  { table: "public.ai_recommendations", subject: "customer", personal: ["rationale"], handlerId: "ai_recommendations", erase: "handler", retention: { kind: "while_shop_exists" }, note: "A refund case the assistant prepared for a person: ids of the order, payment, delivery and return, the amounts the database computed, a reason code, a confidence word and a short advisory text. Exported with the customer's data (found through the customer's orders) and DELETED when the customer is erased: it is an opinion of the assistant, not a record the shop must keep. Deleted with the shop." },
  // Phase 134 (old name 39B part 5): internal notes of the assistant on a conversation. Written only by a database function in an AI run.
  { table: "public.ai_notes", subject: "customer", personal: ["text"], handlerId: "ai_notes", erase: "handler", retention: { kind: "while_shop_exists" }, note: "A short internal remark the assistant left on a conversation for the shop's people; never sent to the customer. The text may mention the customer. Exported with the customer's data (found through the customer's conversations) and DELETED when the customer is erased: it is an opinion of the assistant, not a record the shop must keep. Deleted with the shop." },
  // Phase 141 (old name 39B part 11): follow-up tasks the assistant set on a conversation. Created only by a database function in an AI run.
  { table: "public.followup_tasks", subject: "customer", personal: ["title"], handlerId: "followup_tasks", erase: "handler", retention: { kind: "while_shop_exists" }, note: "A short to-do the assistant set for the shop's people on a conversation; never sent to the customer. The title may mention the customer. Exported with the customer's data (found through the customer's conversations) and DELETED when the customer is erased: it is the assistant's own to-do, not a record the shop must keep. Deleted with the shop." },
  // Phase 116: deliveries. Records kept with the order, 7 years; no name, address or phone (the address stays in the order); a short merchant text at most.
  { table: "public.deliveries", subject: "customer", personal: [], handlerId: "deliveries", erase: "kept_as_proof", retention: { kind: "years", years: 7, note: "kept with the order, legal check" }, note: "One row per delivery of an order: method, status, cash on delivery figures, reason code, tracking number, the rider's user id. No name, address or phone. Kept with the order and exported with the customer's data." },
  { table: "public.delivery_events", subject: "none", personal: ["reason"], erase: "shop_cascade", retention: { kind: "years", years: 7, note: "kept with the delivery" }, note: "Append only history of delivery status changes with who and why. The reason is a short merchant text, no customer data expected." },
  // Phase 170: courier booking. No name, address or phone: only the courier's ids and short status words.
  { table: "public.delivery_jobs", subject: "none", personal: [], erase: "shop_cascade", retention: { kind: "years", years: 7, note: "kept with the delivery" }, note: "One live courier booking job per courier delivery: courier key, the courier's booking id and tracking number, the attempts made, a short reason when a person must step in. No customer data." },
  { table: "public.booking_attempts", subject: "none", personal: [], erase: "shop_cascade", retention: { kind: "years", years: 7, note: "kept with the delivery" }, note: "One row per call to a courier's booking service with our reference and the result. No customer data." },
  { table: "public.tracking_events", subject: "none", personal: [], erase: "shop_cascade", retention: { kind: "years", years: 7, note: "kept with the delivery" }, note: "Append only status words the courier reported about a parcel, with the time. No customer data is stored here." },
  { table: "public.delivery_exceptions", subject: "none", personal: [], erase: "shop_cascade", retention: { kind: "years", years: 7, note: "kept with the delivery" }, note: "One row per problem of a delivery: a kind word, open or resolved, and times. No customer data." },
  { table: "public.delivery_exception_advice", subject: "none", personal: [], erase: "shop_cascade", retention: { kind: "years", years: 7, note: "kept with the delivery" }, note: "Recommended action for a delivery problem, codes only. No customer data." },
  { table: "public.shopify_order_exports", subject: "shop", personal: [], erase: "shop_cascade", retention: { kind: "while_shop_exists" }, note: "Which order was created in Shopify, with its state. Ids and codes only, no customer data." },
  { table: "public.email_addresses", subject: "shop", personal: [], erase: "shop_cascade", retention: { kind: "while_shop_exists" }, note: "The inbound email address of a shop. No customer data." },
  { table: "public.sms_settings", subject: "shop", personal: [], erase: "shop_cascade", retention: { kind: "while_shop_exists" }, note: "Whether a shop sends order SMS. No customer data." },
  { table: "public.sms_messages", subject: "shop", personal: [], erase: "shop_cascade", retention: { kind: "while_shop_exists" }, note: "Which order event was texted. Ids and states only, no number or text." },
  { table: "public.external_refs", subject: "shop", personal: [], erase: "shop_cascade", retention: { kind: "while_shop_exists" }, note: "Which product or variant is which in a connected store, with the store's time of the last copy. Ids only, no customer data." },
  { table: "public.ai_action_proposals", subject: "shop", personal: [], erase: "shop_cascade", retention: { kind: "while_shop_exists" }, note: "A sensitive tool call waiting for a person (phase 33C-1, migration 36; created by the proposal service of 33C-2). SETTLED in 33C-2 (brief item 399): the input holds ids, enum values and numbers only (the registry refuses a sensitive tool whose input schema allows free text, and the service checks the value again), and the summary is written by the backend from that input, so a proposal never holds a customer name, a message or a note. An id that names a customer or an order is not personal data once that row is erased, so no erase handler by customer is needed and the subject stays shop. Deleted with the shop or the run." },
  { table: "public.prompt_eval_runs", subject: "none", personal: [], erase: "shop_cascade", retention: { kind: "while_shop_exists" }, note: "Result of testing a prompt version against the fixed evaluation set: counts and scores only." },
  { table: "public.feature_flags", subject: "user", personal: ["updated_by"], erase: "user_account_flow", retention: { kind: "permanent" }, note: "Feature flags set by platform staff (phase 146, migration 59): flag key, scope, on or off. Only the staff user id is personal. Not reachable by any shop." },
  { table: "public.billing_plan_prices", subject: "none", personal: [], erase: "not_personal", retention: { kind: "permanent" }, note: "Which provider price means which plan (phase 233)." },
  { table: "public.topup_packs", subject: "none", personal: [], erase: "not_personal", retention: { kind: "permanent" }, note: "Top-up packs and prices (phase 242)." },
  { table: "public.billing_events", subject: "shop", personal: [], erase: "not_personal", retention: { kind: "permanent" }, note: "Handled payment provider events: ids and outcome only, kept so none is applied twice (phase 233)." },
  { table: "public.ai_staff_holds", subject: "user", personal: ["set_by"], erase: "user_account_flow", retention: { kind: "while_shop_exists" }, note: "AI stopped for one shop by platform staff (phase 247)." },
  { table: "public.shop_suspensions", subject: "user", personal: ["set_by"], erase: "user_account_flow", retention: { kind: "while_shop_exists" }, note: "Staff suspension of a shop (phase 250)." },
  { table: "public.shop_suspension_changes", subject: "user", personal: ["changed_by"], erase: "user_account_flow", retention: { kind: "permanent" }, note: "Log of staff suspensions (phase 250)." },
  { table: "public.dead_letter_retries", subject: "user", personal: ["changed_by"], erase: "user_account_flow", retention: { kind: "permanent" }, note: "Log of staff job retries (phase 251)." },
  { table: "public.support_access_grants", subject: "user", personal: ["set_by"], erase: "user_account_flow", retention: { kind: "while_shop_exists" }, note: "Time-limited support access (phase 252)." },
  { table: "public.support_access_log", subject: "user", personal: ["changed_by"], erase: "user_account_flow", retention: { kind: "while_shop_exists" }, note: "Who allowed and used support access (phase 252)." },
  { table: "public.ai_admin_changes", subject: "user", personal: ["changed_by"], erase: "user_account_flow", retention: { kind: "permanent" }, note: "Log of AI switch, hold and budget changes by platform staff (phase 247)." },
  { table: "public.billing_admin_changes", subject: "user", personal: ["changed_by"], erase: "user_account_flow", retention: { kind: "permanent" }, note: "Log of plan, subscription and limit changes by platform staff (phase 230)." },
  { table: "public.feature_flag_changes", subject: "user", personal: ["changed_by"], erase: "user_account_flow", retention: { kind: "permanent" }, note: "Log of feature flag changes by platform staff (phase 148, migration 60): which flag, old and new value, the written reason. Kept as the record of who switched what; only the staff user id is personal. Not reachable by any shop." },
  { table: "private.ai_fx_rates", subject: "none", personal: [], erase: "not_personal", retention: { kind: "permanent" }, note: "How much 1 USD is in a currency, entered by staff (phase 271). No personal data." },
  { table: "private.health_alert_sends", subject: "none", personal: [], erase: "not_personal", retention: { kind: "permanent" }, note: "When each health alert was last emailed to our staff (phase 255): a check code and a time." },
  { table: "private.account_deletion_requests", subject: "user", personal: ["user_id"], erase: "kept_as_proof", retention: { kind: "permanent" }, note: "Proof that a person asked to delete their account, when, and what they chose for each shop they solely owned (phase 159, migration 61). After the erase the user id points at an empty profile and names nobody. Not reachable by any shop." },
  { table: "public.platform_cost_entries", subject: "user", personal: ["entered_by"], erase: "user_account_flow", retention: { kind: "permanent" }, note: "Costs of our own platform entered by hand by staff (phase 89, migration 39): month, category, vendor, amount. Kept as accounting record; only the staff user id is personal. Not reachable by any shop." },
  { table: "public.platform_reports", subject: "none", personal: [], erase: "not_personal", retention: { kind: "fixed_days", days: 365 }, note: "Stored Company AI reports (phase 89): backend-built figures and a checked narrative, from class A platform data only; no shop or customer content. Kept 12 months; the purge job comes with the report job." },
  { table: "public.platform_ai_runs", subject: "none", personal: [], erase: "not_personal", retention: { kind: "fixed_days", days: 365 }, note: "AI calls of the platform Company AI (phase 92): codes, counts, tokens, cost estimates and durations only; no prompt, no answer, no shop or customer content. Kept 12 months; the purge job comes with the report job." },
  {
    table: "private.admin_users",
    subject: "user",
    personal: ["user_id", "role"],
    erase: "user_account_flow",
    retention: { kind: "permanent" },
    note: "Our own staff. Offboarding is a staff process (admin phases 51 and 52).",
  },
  {
    table: "public.shop_privacy_settings",
    subject: "none",
    personal: [],
    erase: "shop_cascade",
    retention: { kind: "while_shop_exists" },
    note: "Retention choices of the shop.",
  },
  {
    table: "public.shop_onboarding",
    subject: "none",
    personal: [],
    erase: "shop_cascade",
    retention: { kind: "while_shop_exists" },
    note: "Choices made in the setup wizard (languages, channels, order mode, retention). No names, numbers or account details.",
  },
  {
    table: "public.shop_settings",
    subject: "none",
    personal: [],
    erase: "shop_cascade",
    retention: { kind: "while_shop_exists" },
    note: "Order mode and limit, delivery methods, AI provider, notification channels. No personal data. Free-text AI instructions (later) must be reviewed when added.",
  },
  {
    table: "public.shop_languages",
    subject: "none",
    personal: [],
    erase: "shop_cascade",
    retention: { kind: "while_shop_exists" },
    note: "The dashboard language and the customer languages of the shop.",
  },
  {
    table: "public.products",
    subject: "none",
    personal: [],
    erase: "shop_cascade",
    retention: { kind: "while_shop_exists" },
    note: "Product name, description and status. Merchant business data, no personal data. Products are archived, never deleted, because orders will refer to them.",
  },
  {
    table: "public.product_variants",
    subject: "none",
    personal: [],
    erase: "shop_cascade",
    retention: { kind: "while_shop_exists" },
    note: "Variant label, SKU, price and status. No personal data.",
  },
  {
    table: "public.product_aliases",
    subject: "none",
    personal: [],
    erase: "shop_cascade",
    retention: { kind: "while_shop_exists" },
    note: "Words a shop uses for its own products (Roman Urdu, Urdu script, nicknames), written by a person of the shop. Merchant business data, no personal data. Archived, never deleted.",
  },
  {
    table: "public.shop_courier_rates",
    subject: "none",
    personal: [],
    erase: "shop_cascade",
    retention: { kind: "while_shop_exists" },
    note: "The shop's own courier rates. Business data, no personal data.",
  },
  {
    table: "public.shop_courier_settings",
    subject: "none",
    personal: [],
    erase: "shop_cascade",
    retention: { kind: "while_shop_exists" },
    note: "Which couriers the shop uses, priority and non-secret settings. Credentials are in private.integration_credentials, never here.",
  },
  {
    table: "public.shop_courier_reliability",
    subject: "none",
    personal: [],
    erase: "shop_cascade",
    retention: { kind: "while_shop_exists" },
    note: "Counts and averages of deliveries per courier. No customer data.",
  },
  {
    table: "public.shop_delivery_policies",
    subject: "none",
    personal: [],
    erase: "shop_cascade",
    retention: { kind: "while_shop_exists" },
    note: "The merchant's delivery limits and approval rules. Business data.",
  },
  {
    table: "public.delivery_quotes",
    subject: "none",
    personal: [],
    erase: "shop_cascade",
    retention: { kind: "while_shop_exists" },
    note: "Price and ETA quotes. The request holds only country, city, area, weight band and a cash on delivery flag, no street, name or phone, so it holds no personal data. Expired quotes may be purged by a job (open item).",
  },
  {
    table: "public.courier_selections",
    subject: "none",
    personal: [],
    erase: "shop_cascade",
    retention: { kind: "while_shop_exists" },
    note: "Append-only record of which courier was chosen and why. Scores and reasons only, no personal data.",
  },
  {
    table: "public.inventory_levels",
    subject: "none",
    personal: [],
    erase: "shop_cascade",
    retention: { kind: "while_shop_exists" },
    note: "Stock per variant: quantities only, no personal data.",
  },
  {
    table: "public.stock_reservations",
    subject: "none",
    personal: [],
    erase: "shop_cascade",
    retention: { kind: "while_shop_exists" },
    note: "Stock held for an order: order id (a plain id, no customer data), variant, quantity, status and timer. Retention of 90 days after the final state is a later cleanup job (docs/01 section 7).",
  },
  {
    table: "public.inventory_movements",
    subject: "member",
    personal: ["actor_id", "note"],
    erase: "shop_cascade",
    retention: { kind: "while_shop_exists" },
    note: "Append-only stock ledger. Holds the id of the member who changed stock and a short free-text note typed by the merchant; no customer data. Kept for accounting.",
  },
  {
    table: "public.catalog_import_batches",
    subject: "none",
    personal: [],
    erase: "shop_cascade",
    retention: { kind: "while_shop_exists" },
    note: "Import history: counts, a capped list of problems (row, column, code, message; never cell values) and the file name for display. Rows themselves are not stored.",
  },
  {
    table: "public.whatsapp_templates",
    subject: "none",
    personal: [],
    erase: "shop_cascade",
    retention: { kind: "while_shop_exists" },
    note: "Message texts the shop had Meta approve: name, language, category, body with {{n}} placeholders and status. Shop content, not customer data; a customer's values are filled in only when a message is sent and live in that message.",
  },
  {
    table: "public.notifications",
    subject: "none",
    personal: [],
    erase: "shop_cascade",
    retention: { kind: "while_shop_exists" },
    note: "A kind, a conversation id and a time, never a customer's words or name. A row goes with its conversation (customer erasure) or with the shop. A purge of old rows is not built yet (brief item).",
  },
  {
    table: "public.notification_read_marks",
    subject: "member",
    personal: ["membership_id"],
    erase: "shop_cascade",
    retention: { kind: "while_shop_exists" },
    note: "One time per member: everything before it is read. Goes with the membership or the shop.",
  },
  {
    table: "public.notification_preferences",
    subject: "member",
    personal: ["membership_id"],
    erase: "shop_cascade",
    retention: { kind: "while_shop_exists" },
    note: "A member's own on/off switches per channel (in app, email, push). Goes with the membership or the shop.",
  },
  {
    table: "public.notification_endpoints",
    subject: "member",
    personal: ["membership_id", "token"],
    erase: "shop_cascade",
    retention: { kind: "while_shop_exists" },
    note: "A member's phone push tokens (a device identifier from Expo). The member removes one at sign-out; the worker switches one off when Expo says the device is gone. Goes with the membership or the shop.",
  },
  {
    table: "public.notification_deliveries",
    subject: "member",
    personal: ["membership_id"],
    erase: "shop_cascade",
    retention: { kind: "while_shop_exists" },
    note: "One row per notification, member and channel: sent, skipped or failed, with a short code. No address, token or text. A purge of old rows is not built yet.",
  },
  {
    table: "private.request_keys",
    subject: "user",
    personal: ["user_id"],
    erase: "user_account_flow",
    retention: { kind: "permanent" },
    note: "One random key and a shop id per create-shop request. Tiny; a cleanup job removes old rows once the job queue exists (phase 18).",
  },
  {
    table: "public.consent_records",
    subject: "customer",
    personal: ["customer_id", "user_id"],
    handlerId: "consent",
    erase: "kept_as_proof",
    retention: { kind: "while_shop_exists" },
    note: "Append-only proof of what a person agreed to. Included in the customer export; kept on a deletion request because it holds no name or contact (assumption, legal review).",
  },
  {
    table: "public.data_requests",
    subject: "customer",
    personal: ["customer_id"],
    erase: "kept_as_proof",
    retention: { kind: "while_shop_exists" },
    note: "Proof that an export or deletion was handled. Holds counts only, never the exported content.",
  },
  {
    table: "private.webhook_events",
    subject: "customer",
    personal: ["payload", "external_account_id", "customer_id"],
    handlerId: "webhook_events",
    erase: "handler",
    retention: { kind: "fixed_days", days: 90 },
    note: "Raw provider payloads may hold personal data. Blanked after 90 days (private.purge_webhook_payloads) and on a deletion request for an event linked to the customer; the row skeleton stays. Events not yet linked to a customer are covered by the 90 day rule only.",
  },
  {
    table: "public.customers",
    subject: "customer",
    personal: ["display_name", "phone_e164", "email"],
    handlerId: "customers",
    erase: "handler",
    retention: { kind: "while_shop_exists" },
    note: "Erasure blanks name, number and e-mail and sets anonymized_at; the row stays so orders, consent proof and requests keep a valid link. A database check refuses personal data on an anonymized row.",
  },
  {
    table: "public.customer_addresses",
    subject: "customer",
    personal: ["label", "city", "line1", "line2", "postal_code"],
    handlerId: "customers",
    erase: "handler",
    retention: { kind: "while_shop_exists" },
    note: "Deleted on a deletion request. At most 10 per customer.",
  },
  {
    table: "public.channel_identities",
    subject: "customer",
    personal: ["external_id", "handle"],
    handlerId: "customers",
    erase: "handler",
    retention: { kind: "while_shop_exists" },
    note: "The channel's own id (a phone number on WhatsApp) and the profile name. Deleted on a deletion request, which also removes the thread of the identity.",
  },
  {
    table: "public.conversations",
    subject: "customer",
    personal: ["customer_id", "channel_identity_id"],
    handlerId: "conversations",
    erase: "handler",
    retention: { kind: "setting", key: "retention_chat_days" },
    note: "Holds no text itself. Deleted on a deletion request, and by the chat expiry once it is older than retention_chat_days with no message left.",
  },
  {
    table: "public.messages",
    subject: "customer",
    personal: ["text"],
    handlerId: "conversations",
    erase: "handler",
    retention: { kind: "setting", key: "retention_chat_days" },
    note: "What the customer wrote and what the shop or the AI answered. Deleted on a deletion request and by the chat expiry. The audit log never receives message text.",
  },
  {
    table: "public.message_media",
    subject: "customer",
    personal: ["storage_path", "transcript", "analysis", "sha256"],
    handlerId: "message_media",
    erase: "handler",
    retention: { kind: "setting", key: "retention_media_days" },
    note: "Metadata of voice notes, images and documents. Erasure and expiry blank the transcript and the image analysis (phase 32B: what the AI read from a picture, including payment receipt fields) and mark the row pending_delete; the FILE is removed by the storage job of a later phase (open item): until then the file exists.",
  },
  {
    table: "private.outbox_events",
    subject: "none",
    personal: [],
    erase: "shop_cascade",
    retention: { kind: "fixed_days", days: 30 },
    note: "Ids and small flags only: the payload is a flat object of short values that the service and the database refuse to exceed, so message text and contact details cannot be written. Processed rows are deleted after 30 days (private.purge_outbox_events); dead rows stay until replayed. A handler loads personal data by id from its own tables, which have their own entries.",
  },
];

export interface PlannedEntry {
  table: string;
  phase: string;
  subject: Subject;
  erase: Exclude<EraseRule, "not_personal">;
  retention: RetentionRule;
  note: string;
}

/**
 * Tables that do not exist yet but will hold personal data. When a migration creates one, the isolation registry forces
 * it into TABLES, and the guard test then forces this line to move into DATA_MAP with a real handler.
 */
export const PLANNED: readonly PlannedEntry[] = [

];
