import type { ShopMembership } from "../schemas/shop.js";

/**
 * Which shop is "active" in the apps. A stored choice wins only while it is still one of the
 * caller's shops (a removed membership must not keep a stale choice alive). Suspended and closed
 * shops are never picked automatically. The server still checks membership on every request.
 */
export function pickActiveShop(
  shops: readonly ShopMembership[],
  storedId: string | null,
): ShopMembership | null {
  if (storedId) {
    const stored = shops.find((s) => s.id === storedId);
    if (stored) return stored;
  }
  return shops.find((s) => s.status === "onboarding" || s.status === "active") ?? null;
}
