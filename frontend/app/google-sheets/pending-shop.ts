/** Which ChatDukan shop was picked before leaving for Google. Only a convenience: the signed `state` decides on the server. */
const KEY = "chatdukan.google-sheets.shop";

export function rememberSheetsShop(shopId: string): void {
  try {
    window.sessionStorage.setItem(KEY, shopId);
  } catch {
    /* private mode: the callback page then uses the active shop */
  }
}

export function rememberedSheetsShop(): string | null {
  try {
    return window.sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}

/**
 * Phase 203: a connection started on the phone finishes in a browser that remembered nothing. The shop is inside
 * `state`. This is only a hint: the server checks the signature, the person and the shop.
 */
export function shopIdFromSheetsState(state: string | null): string | null {
  try {
    const body = (state ?? "").split(".")[0] ?? "";
    const claims: unknown = JSON.parse(window.atob(body.replace(/-/g, "+").replace(/_/g, "/")));
    const shopId: unknown = Array.isArray(claims) ? claims[1] : null;
    return typeof shopId === "string" && /^[0-9a-f-]{36}$/i.test(shopId) ? shopId : null;
  } catch {
    return null;
  }
}
