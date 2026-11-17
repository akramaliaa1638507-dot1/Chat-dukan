import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import type { ReactNode } from "react";
import { pickActiveShop } from "../shop/pick-active.js";
import type { ShopMembership } from "../schemas/shop.js";
import { useMyShops } from "./use-shops.js";

/**
 * Where the chosen shop id is remembered between launches. Web: localStorage. Mobile: SecureStore.
 * It is only a preference. A removed or foreign id is ignored because pickActiveShop checks the list,
 * and the server checks membership on every request anyway.
 */
export interface ActiveShopStorage {
  get(): Promise<string | null> | string | null;
  set(shopId: string | null): Promise<void> | void;
}

interface ActiveShopState {
  /** True until both the shop list and the stored choice have loaded. */
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  shops: readonly ShopMembership[];
  activeShop: ShopMembership | null;
  setActiveShopId(id: string): void;
}

const ActiveShopContext = createContext<ActiveShopState | null>(null);

export function ActiveShopProvider(props: { storage: ActiveShopStorage; children: ReactNode }) {
  const { storage } = props;
  const shopsQuery = useMyShops();
  const [storedId, setStoredId] = useState<string | null>(null);
  const [storageReady, setStorageReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.resolve(storage.get())
      .then((id) => {
        if (!cancelled) setStoredId(id);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setStorageReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, [storage]);

  const setActiveShopId = useCallback(
    (id: string) => {
      setStoredId(id);
      void Promise.resolve(storage.set(id)).catch(() => undefined);
    },
    [storage],
  );

  const shops = useMemo(() => shopsQuery.data?.shops ?? [], [shopsQuery.data]);
  const value = useMemo<ActiveShopState>(
    () => ({
      isLoading: shopsQuery.isPending || !storageReady,
      isError: shopsQuery.isError,
      error: shopsQuery.error,
      shops,
      activeShop: pickActiveShop(shops, storedId),
      setActiveShopId,
    }),
    [
      shopsQuery.isPending,
      shopsQuery.isError,
      shopsQuery.error,
      storageReady,
      shops,
      storedId,
      setActiveShopId,
    ],
  );

  return createElement(ActiveShopContext.Provider, { value }, props.children);
}

export function useActiveShop(): ActiveShopState {
  const state = useContext(ActiveShopContext);
  if (!state) throw new Error("useActiveShop must be used inside ActiveShopProvider");
  return state;
}
