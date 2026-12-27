/** Which ChatDukan shop was picked before leaving for Shopify. Only a convenience: the signed `state` decides on the server. */
const KEY = "chatdukan.shopify.shop";

export function rememberShop(shopId: string): void {
  try {
    window.sessionStorage.setItem(KEY, shopId);
  } catch {
    /* private mode: the callback page then uses the active shop */
  }
}

export function rememberedShop(): string | null {
  try {
    return window.sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}
