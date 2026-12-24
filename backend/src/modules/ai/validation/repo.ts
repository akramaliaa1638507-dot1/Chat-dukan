import type { Queryable } from "../../../db/pool.js";
import { cityKey } from "./delivery.js";
import type { CourierCoverage, DeliveryFacts, DeliveryMethod } from "./delivery.js";

export interface ContextFactsRow {
  country: string;
  facts: DeliveryFacts;
}
export interface ContextRepo {
  load(q: Queryable, shopId: string): Promise<ContextFactsRow | null>;
}

const METHODS: readonly DeliveryMethod[] = ["own_riders", "couriers"];

/**
 * Reads only, ONE shop: its country, the delivery methods it switched on, the couriers it enabled with where each serves, and the cash on
 * delivery policy. `courier_serviceability` is platform reference data (read policy for the API role); the other tables are the shop's.
 */
export const pgContextRepo: ContextRepo = {
  async load(q, shopId) {
    const { rows: shop } = await q.query<{ country: string; methods: string[] | null }>(
      `select s.business_country::text as country, ss.delivery_methods as methods
         from public.shops s left join public.shop_settings ss on ss.shop_id = s.id where s.id = $1`,
      [shopId],
    );
    const s = shop[0];
    if (!s) return null;
    const methods = (s.methods ?? []).filter((m): m is DeliveryMethod =>
      (METHODS as readonly string[]).includes(m),
    );
    const { rows: cov } = await q.query<{
      courier_key: string;
      city: string | null;
      cod_supported: boolean;
    }>(
      `select cs.courier_key, cs.city, cs.cod_supported
         from public.shop_courier_settings sc
         join public.courier_serviceability cs on cs.courier_key = sc.courier_key
        where sc.shop_id = $1 and sc.enabled and cs.active and cs.country_code = $2 and cs.service_level = 'standard'`,
      [shopId, s.country.toUpperCase()],
    );
    const { rows: pol } = await q.query<{ cod_allowed: boolean }>(
      "select cod_allowed from public.shop_delivery_policies where shop_id = $1",
      [shopId],
    );
    const coverage: CourierCoverage[] = cov.map((r) => ({
      courierKey: r.courier_key,
      city: r.city === null ? null : cityKey(r.city),
      codSupported: r.cod_supported,
    }));
    return {
      country: s.country.toUpperCase(),
      facts: { methods, coverage, codAllowed: pol[0]?.cod_allowed ?? true },
    };
  },
};
