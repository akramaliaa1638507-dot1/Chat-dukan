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
    note: "The signed-in person's own profile. Deleted with the account (account closure flow, not built yet).",
  },
  {
    table: "public.shops",
    subject: "shop",
    personal: ["name"],
    erase: "shop_cascade",
    retention: { kind: "while_shop_exists" },
    note: "Business data. A closed shop follows the deletion countdown (docs/01 section 12).",
  },
  {
    table: "public.roles",
    subject: "none",
    personal: [],
    erase: "shop_cascade",
    retention: { kind: "while_shop_exists" },
    note: "Role definitions, no personal data.",
  },
  {
    table: "public.role_permissions",
    subject: "none",
    personal: [],
    erase: "not_personal",
    retention: { kind: "permanent" },
    note: "Role to permission links.",
  },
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
    retention: {
      kind: "years",
      years: 2,
      note: "at least 24 months (docs/03 section 8). Append-only; expiry by a reviewed maintenance path, not built.",
    },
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
  {
    table: "public.ai_agents",
    subject: "none",
    personal: [],
    erase: "shop_cascade",
    retention: { kind: "while_shop_exists" },
    note: "Agent configuration.",
  },
  {
    table: "public.ai_tool_grants",
    subject: "none",
    personal: [],
    erase: "shop_cascade",
    retention: { kind: "while_shop_exists" },
    note: "Tool permissions of an agent.",
  },
  {
    table: "public.ai_budgets",
    subject: "none",
    personal: [],
    erase: "shop_cascade",
    retention: { kind: "while_shop_exists" },
    note: "AI spending limits.",
  },
  {
    table: "public.ai_kill_switches",
    subject: "none",
    personal: ["reason"],
    erase: "shop_cascade",
    retention: { kind: "while_shop_exists" },
    note: "Free text reason written by staff; no customer data expected.",
  },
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
    personal: ["storage_path", "transcript", "sha256"],
    handlerId: "message_media",
    erase: "handler",
    retention: { kind: "setting", key: "retention_media_days" },
    note: "Metadata of voice notes, images and documents. Erasure and expiry blank the transcript and mark the row pending_delete; the FILE is removed by the storage job of a later phase (open item): until then the file exists.",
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
  {
    table: "public.orders",
    phase: "26 to 30",
    subject: "customer",
    erase: "handler",
    retention: { kind: "years", years: 7, note: "accounting law, legal check" },
    note: "Personal fields in snapshots are blanked, financial facts stay.",
  },
  {
    table: "public.payments",
    phase: "34 to 39",
    subject: "customer",
    erase: "handler",
    retention: { kind: "years", years: 7, note: "accounting law, legal check" },
    note: "Proof screenshots follow the payment.",
  },
  {
    table: "public.ai_runs",
    phase: "24",
    subject: "customer",
    erase: "handler",
    retention: { kind: "fixed_days", days: 30 },
    note: "Prompt and output text in redacted form, kept 30 days; metrics 12 months.",
  },
  {
    table: "public.ai_agent_runs",
    phase: "33A",
    subject: "customer",
    erase: "handler",
    retention: { kind: "years", years: 1, note: "run records follow the audit and cost rules" },
    note: "Agent runs: covered by export and deletion (docs/05 section 19, phase 9 row).",
  },
  {
    table: "public.ai_tool_calls",
    phase: "33A",
    subject: "customer",
    erase: "handler",
    retention: { kind: "fixed_days", days: 30 },
    note: "Inputs are redacted summaries with a hash; erased with the run.",
  },
  {
    table: "public.ai_memory_items",
    phase: "33B",
    subject: "customer",
    erase: "handler",
    retention: { kind: "setting", key: "ai_memory_days" },
    note: "Assistant memory: expires by the merchant's setting, viewable and deletable by the merchant, deleted with the shop (docs/05 section 10).",
  },
  {
    table: "public.ai_notes",
    phase: "39B",
    subject: "customer",
    erase: "handler",
    retention: { kind: "while_shop_exists" },
    note: "Internal notes written by the assistant; may mention a customer.",
  },
  {
    table: "public.ai_action_proposals",
    phase: "33C",
    subject: "customer",
    erase: "handler",
    retention: { kind: "years", years: 1, note: "follows the audit rule" },
    note: "Proposals can name customers or orders.",
  },
  {
    table: "public.ai_recommendations",
    phase: "39A",
    subject: "customer",
    erase: "handler",
    retention: { kind: "while_shop_exists" },
    note: "Refund and payment hints about a customer's order.",
  },
];
