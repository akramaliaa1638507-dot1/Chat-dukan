/**
 * One subscription system for both products (owner, 2026-12-30). `plans.products` says what a plan includes, so
 * "CashFlow only" is just a plan. A plan includes both unless it says otherwise (same default as migration 113).
 */
export const PRODUCTS = ["chatdukan", "cashflow"] as const;
export type PlanProduct = (typeof PRODUCTS)[number];

export function productsOfPlan(products: unknown): readonly PlanProduct[] {
  if (products === undefined || products === null) return PRODUCTS;
  if (!Array.isArray(products)) return [];
  return PRODUCTS.filter((p) => products.includes(p));
}

export function planIncludes(products: unknown, product: PlanProduct): boolean {
  return productsOfPlan(products).includes(product);
}

/** What a member of a shop without the ChatDukan product may still do: the account, the team, the bill and CashFlow. */
const WITHOUT_CHATDUKAN: readonly string[] = [
  "shop.read", "settings.write", "members.manage", "roles.manage", "billing.read", "billing.manage", "privacy.manage", "audit.read",
  "cashflow.read", "cashflow.write", "cashflow.approve",
];

/** Selling permissions fall away in a CashFlow only shop, so the menu hides those screens and the server refuses them. */
export function permissionsForProducts(permissions: readonly string[], sells: boolean): string[] {
  return sells ? [...permissions] : permissions.filter((p) => WITHOUT_CHATDUKAN.includes(p));
}

/** False for a member of a CashFlow only shop, whose selling permissions were taken away. */
export function sellsProducts(permissions: readonly string[]): boolean {
  return permissions.some((p) => !WITHOUT_CHATDUKAN.includes(p));
}
