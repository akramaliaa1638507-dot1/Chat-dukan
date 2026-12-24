import { PROVIDER_KEYS } from "./types.js";
import type { AIProviderAdapter, ProviderKey } from "./types.js";

export interface AdapterRegistry {
  get(key: ProviderKey): AIProviderAdapter | undefined;
  keys(): readonly ProviderKey[];
}

/** One adapter per provider key, checked when the process starts (a duplicate or an unknown key is a bug, not a runtime surprise). */
export function createAdapterRegistry(adapters: readonly AIProviderAdapter[]): AdapterRegistry {
  const byKey = new Map<ProviderKey, AIProviderAdapter>();
  for (const a of adapters) {
    if (!(PROVIDER_KEYS as readonly string[]).includes(a.key))
      throw new Error(`ai adapter "${a.key}" is not a known provider key`);
    if (byKey.has(a.key)) throw new Error(`ai adapter "${a.key}" is registered twice`);
    byKey.set(a.key, a);
  }
  return { get: (k) => byKey.get(k), keys: () => [...byKey.keys()] };
}
