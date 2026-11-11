import type { ActiveShopStorage } from "@chatdukan/shared/hooks";

const KEY = "chatdukan.activeShop";

/** Only a preference (which shop to open first). Storage can be blocked, so every call is guarded. */
export const activeShopStorage: ActiveShopStorage = {
  get() {
    try {
      return window.localStorage.getItem(KEY);
    } catch {
      return null;
    }
  },
  set(shopId) {
    try {
      if (shopId) window.localStorage.setItem(KEY, shopId);
      else window.localStorage.removeItem(KEY);
    } catch {
      /* ignore */
    }
  },
};
