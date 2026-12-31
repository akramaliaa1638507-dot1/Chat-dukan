/**
 * Permission keys (docs/03 section 3). The database table `permissions` holds the same list;
 * backend/src/db/seed-sync.test.ts fails if the two differ.
 */
export const PERMISSIONS = [
  "shop.read",
  "settings.write",
  "members.manage",
  "roles.manage",
  "catalog.read",
  "catalog.write",
  "inventory.read",
  "inventory.adjust",
  "conversations.read",
  "messages.send",
  "conversations.assign",
  "orders.read",
  "orders.create",
  "orders.approve",
  "orders.cancel",
  "payments.read",
  "payments.review",
  "refunds.approve",
  "delivery.read",
  "delivery.update",
  "delivery.assign",
  "integrations.manage",
  "ai.manage",
  "ai.use",
  "ai.approve",
  "billing.read",
  "billing.manage",
  "privacy.manage",
  "audit.read",
  "cashflow.read",
  "cashflow.write",
  "cashflow.approve",
] as const;

export type PermissionKey = (typeof PERMISSIONS)[number];

export const SYSTEM_ROLE_KEYS = ["owner", "admin", "staff", "rider"] as const;

export function isPermissionKey(value: string): value is PermissionKey {
  return (PERMISSIONS as readonly string[]).includes(value);
}

/** UI hint only. The server decides; hiding a button never replaces the server check. */
export function hasPermission(permissions: readonly string[], key: PermissionKey): boolean {
  return permissions.includes(key);
}
