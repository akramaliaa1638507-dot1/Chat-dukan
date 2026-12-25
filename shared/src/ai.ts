/**
 * AI governance vocabulary (docs/05 sections 4, 5, 6). One list per concept, used by the backend now and by the
 * web and mobile apps later. The database has matching CHECK constraints (migrations 6 and 68); backend tests compare them.
 */

export const AGENT_SCOPES = ["shop", "platform"] as const;
export type AgentScope = (typeof AGENT_SCOPES)[number];

export const AGENT_KINDS = ["customer_chat", "merchant_assistant", "company_assistant", "logistics_exception"] as const;
export type AgentKind = (typeof AGENT_KINDS)[number];

/** Which scope each agent kind lives in. Company AI is the only platform agent. */
export const AGENT_KIND_SCOPE: Record<AgentKind, AgentScope> = {
  customer_chat: "shop",
  merchant_assistant: "shop",
  company_assistant: "platform",
  logistics_exception: "shop",
};

export const AGENT_STATUSES = ["active", "paused", "disabled"] as const;
export type AgentStatus = (typeof AGENT_STATUSES)[number];

/** 0 read_only, 1 draft, 2 bounded, 3 approval (docs/05 section 5). */
export const AUTONOMY_LEVELS = [0, 1, 2, 3] as const;
export type AutonomyLevel = (typeof AUTONOMY_LEVELS)[number];

export const RISK_CLASSES = ["read", "draft", "bounded_write", "sensitive", "forbidden"] as const;
export type RiskClass = (typeof RISK_CLASSES)[number];

/** Lowest autonomy level at which a tool of this class may run at all. `forbidden` never runs. */
export const MIN_AUTONOMY: Record<RiskClass, AutonomyLevel | null> = {
  read: 0,
  draft: 1,
  bounded_write: 2,
  sensitive: 3,
  forbidden: null,
};

/**
 * Platform permissions (our staff, docs/03 section 16). They are NOT rows in `public.permissions`: that table
 * holds shop permissions that a shop owner can give to shop roles, and a shop must never be able to hold these.
 * They are checked in code against `private.admin_users` roles in phases 51 and 52. A test fails if one appears
 * in the database seed.
 */
export const PLATFORM_PERMISSIONS = [
  "platform_ai.use",
  "platform_ai.approve",
  "platform_ai.manage",
  "platform_ai.killswitch",
] as const;
export type PlatformPermissionKey = (typeof PLATFORM_PERMISSIONS)[number];

/**
 * Tool keys that must NEVER have an executor, in either scope, at any autonomy level or approval state
 * (docs/05 section 5.1). They exist only as documented denials: the registry refuses to register them and a test
 * fails if one is registered. Human-only routes do these things.
 */
export const FORBIDDEN_TOOL_KEYS = [
  "payment.confirm",
  "payment.mark_failed",
  "payment.mark_refunded",
  "payment.set_verification_level",
  "refund.approve",
  "refund.reject",
  "refund.execute",
  "refund.change_amount",
  "refund.call_provider",
  "access.create_role",
  "access.change_permissions",
  "access.change_tool_grants",
  "access.change_autonomy",
  "ai.change_budget",
  "ai.change_kill_switch",
  "ai.change_prompt",
  "ai.change_eval_gate",
  "credentials.read",
  "credentials.rotate",
  "credentials.reveal",
  "billing.change_plan",
  "billing.change_subscription",
  "shop.suspend",
  "shop.enable",
  "user.suspend",
  "user.enable",
  "data.delete",
  "privacy.run_deletion",
  "shop.change_order_mode",
  "shop.change_value_limit",
  "support.impersonate",
  "support.open_session",
  "net.call_url",
  "sql.run",
  "code.run",
] as const;

/**
 * Phase 33C-2 (docs/05 section 7.2 rule 5): what can NEVER become an action proposal. Money, refund and security actions are done by people on
 * human routes; approving a proposal must never be a way around that. These lists are a net on top of FORBIDDEN_TOOL_KEYS: a `sensitive` tool whose
 * key starts with one of the prefixes, or whose `requiredPermission` is one of the permissions, is refused at registration. (Refund REQUESTS are a
 * level 2 `bounded_write`, decision D12, so they never reach a proposal.)
 */
export const NOT_PROPOSABLE_KEY_PREFIXES = [
  "payment.",
  "refund.",
  "billing.",
  "access.",
  "credentials.",
  "privacy.",
  "data.",
  "support.",
  "net.",
  "sql.",
  "code.",
  "user.",
  "ai.change_",
] as const;

export const NOT_PROPOSABLE_PERMISSIONS = [
  "payments.review",
  "refunds.approve",
  "billing.manage",
  "roles.manage",
  "members.manage",
  "integrations.manage",
  "settings.write",
  "privacy.manage",
  "ai.manage",
  "ai.approve",
] as const;
