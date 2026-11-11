import type { ActiveShopStorage } from "@chatdukan/shared/hooks";
import * as SecureStore from "expo-secure-store";

const KEY = "chatdukan.activeShop";

/** Only a preference (which shop to open first), so no new package is needed: SecureStore is already used for the session. */
export const activeShopStorage: ActiveShopStorage = {
  async get() {
    try {
      return await SecureStore.getItemAsync(KEY);
    } catch {
      return null;
    }
  },
  async set(shopId) {
    try {
      if (shopId) await SecureStore.setItemAsync(KEY, shopId);
      else await SecureStore.deleteItemAsync(KEY);
    } catch {
      /* ignore */
    }
  },
};
