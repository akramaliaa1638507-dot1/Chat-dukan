import type { IncomingHttpHeaders } from "node:http";
import type { TxRunner } from "../../db/pool.js";
import { HttpError } from "../../problem.js";
import { applyBillingEvent, type BillingEvent, type BillingProvider } from "./provider.js";

export interface BillingWebhookService {
  receive(providerKey: string, raw: Buffer, headers: IncomingHttpHeaders): Promise<void>;
}

const notFound = () => new HttpError(404, "not_found", "Not found");
export const noBillingWebhooks: BillingWebhookService = { receive: () => Promise.reject(notFound()) };

/** Phase 234: the same steps for every provider: signature on the raw body, then parse, then one database function. */
export function createBillingWebhookService(deps: {
  tx: Pick<TxRunner, "inJobTx">;
  providers: readonly BillingProvider[];
  logger?: { warn(obj: Record<string, unknown>, msg: string): void };
  now?: () => number;
}): BillingWebhookService {
  const byKey = new Map(deps.providers.map((p) => [p.key, p]));
  const now = deps.now ?? Date.now;
  return {
    async receive(providerKey, raw, headers) {
      const provider = byKey.get(providerKey);
      if (!provider) throw notFound();
      const flat: Record<string, string | undefined> = {};
      for (const [k, v] of Object.entries(headers)) if (typeof v === "string") flat[k] = v;
      if (!provider.verify(raw, flat, now())) throw new HttpError(401, "invalid_signature", "Invalid signature");
      let event: BillingEvent | null;
      try {
        event = provider.parse(raw);
      } catch {
        throw new HttpError(400, "invalid_payload", "The event could not be read");
      }
      if (!event) return;
      const found = event;
      const outcome = await deps.tx.inJobTx(null, (q) => applyBillingEvent(q, provider.key, found));
      if (outcome === "unknown_price" || outcome === "unknown_shop") deps.logger?.warn({ provider: provider.key, outcome, event: found.eventRef }, "billing event not applied");
      // Not recorded by the database, so a retry works once the price is mapped.
      if (outcome === "unknown_price") throw new HttpError(503, "price_not_mapped", "The price is not mapped to a plan yet");
    },
  };
}
