import { CAPABILITY_OPERATION } from "./adapter.js";
import type { CourierAdapter } from "./adapter.js";

/** Problems with an adapter, in words. Empty means the adapter keeps its promises. */
export function checkAdapterContract(a: CourierAdapter): string[] {
  const problems: string[] = [];
  if (!/^[a-z][a-z0-9_]{1,40}$/.test(a.key))
    problems.push(`key "${a.key}" is not a valid adapter key`);
  for (const cap of a.capabilities) {
    const op = CAPABILITY_OPERATION[cap];
    if (op !== undefined && typeof a[op] !== "function")
      problems.push(`declares "${cap}" but has no ${String(op)}()`);
  }
  if (a.capabilities.has("webhook") && typeof a.parseWebhook !== "function")
    problems.push('declares "webhook" but has no parseWebhook()');
  for (const [cap, op] of Object.entries(CAPABILITY_OPERATION)) {
    if (!a.capabilities.has(cap as never) && op !== undefined && typeof a[op] === "function")
      problems.push(`has ${String(op)}() but does not declare "${cap}"`);
  }
  return problems;
}

/**
 * The code side of the registry. The database side is `public.couriers` (which providers exist, where, with what flags);
 * this map says which code handles an `adapter_key`. A courier row may be switched to `available` only when its adapter is
 * registered here (the database also refuses `available` without an adapter_key).
 */
export class CourierRegistry {
  private readonly adapters = new Map<string, CourierAdapter>();

  register(adapter: CourierAdapter): this {
    const problems = checkAdapterContract(adapter);
    if (problems.length > 0)
      throw new Error(`courier adapter "${adapter.key}" is invalid: ${problems.join("; ")}`);
    if (this.adapters.has(adapter.key))
      throw new Error(`courier adapter "${adapter.key}" is already registered`);
    this.adapters.set(adapter.key, adapter);
    return this;
  }

  get(key: string): CourierAdapter | undefined {
    return this.adapters.get(key);
  }

  keys(): string[] {
    return [...this.adapters.keys()].sort();
  }
}

/** No provider is integrated yet (brief 3.5: couriers are added one by one, phase 40). */
export const courierRegistry = new CourierRegistry();
