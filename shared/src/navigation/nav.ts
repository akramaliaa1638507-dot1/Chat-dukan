import type { PermissionKey } from "../permissions.js";

/**
 * Navigation of the merchant dashboard (phase 12). One list, shared by web and mobile, so both show the same places in
 * the same order. A place appears in the menu only when it is `available` (its phase is built) and the person may use it.
 * Each later phase flips `available` on its own line and adds its screen; nothing else in the shell changes.
 * The routes are web paths; mobile uses the same keys.
 */
export const NAV_KEYS = [
  "home",
  "conversations",
  "notifications",
  "assistant",
  "orders",
  "deliveries",
  "refund_advice",
  "refunds",
  "cashflow",
  "delivery_problems",
  "products",
  "inventory",
  "catalog",
  "web_chat",
  "whatsapp",
  "telegram",
  "shopify",
  "woocommerce",
  "google_sheets",
  "email",
  "sms",
  "meta_chat",
  "customers",
  "payments",
  "team",
  "settings",
  "instructions",
  "ai_limits",
  "billing",
  "privacy",
  "support_access",
  "account",
] as const;
export type NavKey = (typeof NAV_KEYS)[number];

export type Platform = "web" | "mobile";

export type NavGroup = "main" | "manage" | "account";

export interface NavItem {
  key: NavKey;
  /** Translation key `nav.<key>`. */
  labelKey: `nav.${NavKey}`;
  /** Web path. */
  path: string;
  group: NavGroup;
  /** Shop permission needed to see it. Omitted: any signed-in person. */
  permission?: PermissionKey;
  /** False until the phase that builds the screen. */
  available: boolean;
  /** Shown while the shop is still in the setup wizard (everything else is hidden then). */
  duringSetup: boolean;
  /** The plan phase that builds it. */
  phase: string;
  /** Where the screen exists. Privacy and the catalog link are web only (written exceptions, mobile gets them later). */
  platforms: readonly Platform[];
}

export const DASHBOARD_ROOT = "/dashboard";

export const NAV_ITEMS: readonly NavItem[] = [
  { key: "home", labelKey: "nav.home", path: DASHBOARD_ROOT, group: "main", available: true, duringSetup: true, phase: "12", platforms: ["web", "mobile"] },
  { key: "conversations", labelKey: "nav.conversations", path: `${DASHBOARD_ROOT}/conversations`, group: "main", permission: "conversations.read", available: true, duringSetup: false, phase: "19B", platforms: ["web", "mobile"] },
  { key: "notifications", labelKey: "nav.notifications", path: `${DASHBOARD_ROOT}/notifications`, group: "main", permission: "conversations.read", available: true, duringSetup: false, phase: "23-2", platforms: ["web", "mobile"] },
  { key: "assistant", labelKey: "nav.assistant", path: `${DASHBOARD_ROOT}/assistant`, group: "main", permission: "ai.use", available: true, duringSetup: false, phase: "33B-3b", platforms: ["web", "mobile"] },
  { key: "orders", labelKey: "nav.orders", path: `${DASHBOARD_ROOT}/orders`, group: "main", permission: "orders.read", available: false, duringSetup: false, phase: "26", platforms: ["web", "mobile"] },
  { key: "deliveries", labelKey: "nav.deliveries", path: `${DASHBOARD_ROOT}/deliveries`, group: "main", permission: "delivery.read", available: true, duringSetup: false, phase: "120", platforms: ["web", "mobile"] },
  { key: "delivery_problems", labelKey: "nav.delivery_problems", path: `${DASHBOARD_ROOT}/delivery-problems`, group: "main", permission: "delivery.assign", available: true, duringSetup: false, phase: "181", platforms: ["web", "mobile"] },
  { key: "refund_advice", labelKey: "nav.refund_advice", path: `${DASHBOARD_ROOT}/refund-advice`, group: "main", permission: "payments.read", available: true, duringSetup: false, phase: "126", platforms: ["web", "mobile"] },
  { key: "refunds", labelKey: "nav.refunds", path: `${DASHBOARD_ROOT}/refunds`, group: "main", permission: "payments.read", available: true, duringSetup: false, phase: "128", platforms: ["web", "mobile"] },
  { key: "cashflow", labelKey: "nav.cashflow", path: `${DASHBOARD_ROOT}/cashflow`, group: "main", permission: "cashflow.read", available: true, duringSetup: false, phase: "279", platforms: ["web"] },
  { key: "products", labelKey: "nav.products", path: `${DASHBOARD_ROOT}/products`, group: "main", permission: "catalog.read", available: true, duringSetup: false, phase: "13", platforms: ["web", "mobile"] },
  { key: "inventory", labelKey: "nav.inventory", path: `${DASHBOARD_ROOT}/inventory`, group: "main", permission: "inventory.read", available: true, duringSetup: false, phase: "15", platforms: ["web", "mobile"] },
  { key: "catalog", labelKey: "nav.catalog", path: `${DASHBOARD_ROOT}/catalog`, group: "main", permission: "catalog.write", available: true, duringSetup: false, phase: "16", platforms: ["web"] },
  { key: "web_chat", labelKey: "nav.web_chat", path: `${DASHBOARD_ROOT}/web-chat`, group: "main", permission: "integrations.manage", available: true, duringSetup: false, phase: "21", platforms: ["web"] },
  { key: "whatsapp", labelKey: "nav.whatsapp", path: `${DASHBOARD_ROOT}/whatsapp`, group: "main", permission: "integrations.manage", available: true, duringSetup: false, phase: "22B", platforms: ["web", "mobile"] },
  { key: "telegram", labelKey: "nav.telegram", path: `${DASHBOARD_ROOT}/telegram`, group: "main", permission: "integrations.manage", available: true, duringSetup: false, phase: "169", platforms: ["web", "mobile"] },
  { key: "shopify", labelKey: "nav.shopify", path: `${DASHBOARD_ROOT}/shopify`, group: "main", permission: "integrations.manage", available: true, duringSetup: false, phase: "187", platforms: ["web", "mobile"] },
  { key: "woocommerce", labelKey: "nav.woocommerce", path: `${DASHBOARD_ROOT}/woocommerce`, group: "main", permission: "integrations.manage", available: true, duringSetup: false, phase: "198", platforms: ["web", "mobile"] },
  { key: "google_sheets", labelKey: "nav.google_sheets", path: `${DASHBOARD_ROOT}/google-sheets`, group: "main", permission: "integrations.manage", available: true, duringSetup: false, phase: "202", platforms: ["web", "mobile"] },
  { key: "email", labelKey: "nav.email", path: `${DASHBOARD_ROOT}/email`, group: "main", permission: "integrations.manage", available: true, duringSetup: false, phase: "210", platforms: ["web", "mobile"] },
  { key: "sms", labelKey: "nav.sms", path: `${DASHBOARD_ROOT}/sms`, group: "main", permission: "integrations.manage", available: true, duringSetup: false, phase: "217", platforms: ["web", "mobile"] },
  { key: "meta_chat", labelKey: "nav.meta_chat", path: `${DASHBOARD_ROOT}/meta-chat`, group: "main", permission: "integrations.manage", available: true, duringSetup: false, phase: "224", platforms: ["web", "mobile"] },
  { key: "customers", labelKey: "nav.customers", path: `${DASHBOARD_ROOT}/customers`, group: "main", permission: "conversations.read", available: true, duringSetup: false, phase: "19B", platforms: ["web", "mobile"] },
  { key: "payments", labelKey: "nav.payments", path: `${DASHBOARD_ROOT}/payments`, group: "main", permission: "payments.read", available: false, duringSetup: false, phase: "34", platforms: ["web", "mobile"] },
  { key: "team", labelKey: "nav.team", path: `${DASHBOARD_ROOT}/team`, group: "manage", permission: "members.manage", available: false, duringSetup: false, phase: "11A (proposed)", platforms: ["web", "mobile"] },
  { key: "settings", labelKey: "nav.settings", path: `${DASHBOARD_ROOT}/settings`, group: "manage", permission: "settings.write", available: true, duringSetup: false, phase: "11", platforms: ["web", "mobile"] },
  { key: "instructions", labelKey: "nav.instructions", path: `${DASHBOARD_ROOT}/instructions`, group: "manage", permission: "ai.manage", available: true, duringSetup: false, phase: "30", platforms: ["web", "mobile"] },
  { key: "ai_limits", labelKey: "nav.ai_limits", path: `${DASHBOARD_ROOT}/ai-limits`, group: "manage", permission: "ai.manage", available: true, duringSetup: false, phase: "33-3A", platforms: ["web", "mobile"] },
  { key: "billing", labelKey: "nav.billing", path: `${DASHBOARD_ROOT}/billing`, group: "manage", permission: "billing.read", available: true, duringSetup: false, phase: "231", platforms: ["web", "mobile"] },
  { key: "privacy", labelKey: "nav.privacy", path: `${DASHBOARD_ROOT}/privacy`, group: "manage", permission: "privacy.manage", available: true, duringSetup: false, phase: "9", platforms: ["web"] },
  { key: "support_access", labelKey: "nav.support_access", path: `${DASHBOARD_ROOT}/support-access`, group: "manage", permission: "privacy.manage", available: true, duringSetup: false, phase: "252", platforms: ["web", "mobile"] },
  { key: "account", labelKey: "nav.account", path: `${DASHBOARD_ROOT}/account`, group: "account", available: true, duringSetup: true, phase: "5", platforms: ["web", "mobile"] },
];

export interface NavContext {
  platform: Platform;
  /** Permissions of the person in the active shop. Empty when there is no active shop. */
  permissions: readonly string[];
  /** The active shop is still in the setup wizard. */
  settingUp: boolean;
  /** The person belongs to at least one shop. */
  hasShop: boolean;
}

/**
 * What the menu shows. The menu is a convenience, never the protection: the server checks the permission on every call
 * (docs/03 section 3), so a place missing here is not "secured" and a place shown here is not "allowed".
 */
export function visibleNavItems(ctx: NavContext): NavItem[] {
  return NAV_ITEMS.filter((item) => {
    if (!item.available || !item.platforms.includes(ctx.platform)) return false;
    if (ctx.settingUp) return item.duringSetup;
    if (item.permission !== undefined) return ctx.hasShop && ctx.permissions.includes(item.permission);
    return true;
  });
}

/** Which menu entry a web path belongs to: the longest matching path, so `/dashboard/settings/x` is settings. */
export function activeNavKey(pathname: string): NavKey | null {
  // Trailing slashes are cut with a loop, not a regular expression, which can be slow on a very long run of "/".
  let end = pathname.length;
  while (end > 0 && pathname[end - 1] === "/") end -= 1;
  const clean = pathname.length > 1 ? pathname.slice(0, end) : pathname;
  let best: NavItem | null = null;
  for (const item of NAV_ITEMS) {
    const hit = clean === item.path || clean.startsWith(`${item.path}/`);
    if (hit && (best === null || item.path.length > best.path.length)) best = item;
  }
  return best?.key ?? null;
}

/** The first place a person can go when the one they asked for is not for them. */
export function homeItem(): NavItem {
  return NAV_ITEMS[0] as NavItem;
}
