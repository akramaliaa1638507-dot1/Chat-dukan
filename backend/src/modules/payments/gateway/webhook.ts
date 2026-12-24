import { PermanentJobError, RetryLaterError } from "../../../jobs/errors.js";
import type { WebhookEventHandler, WebhookHandlerEntry } from "../../../jobs/registry.js";
import type { WebhookRegistry } from "../../../webhooks/registry.js";
import { HttpError } from "../../../problem.js";
import type { GatewayRegistry } from "./registry.js";
import type { PaymentGatewayService } from "./service.js";

/**
 * Phase 108: the job that turns one accepted gateway webhook into a payment change. The webhook was already checked (signature, replay window, the merchant's
 * own account) and stored by the framework; here only a POINTER is taken from it (`paymentRefOf`: the provider's payment id). Everything that decides money
 * is in `applyGatewayEvent`, which asks the provider itself. So a forged or replayed body can at most make us ask the provider about a payment that exists.
 *  - an event that is not about a payment (no pointer) is done: nothing to do;
 *  - a provider we have no gateway for is permanent (it can never work);
 *  - a provider that cannot be asked (502) and a payment that changed meanwhile (409) are tried again later by the inbox, with backoff;
 *  - every other answer of the service (nothing changed, a payment that is not ours, a mismatch, a late payment) is a finished event: the reasons that need
 *    a person (`mismatch`, `late_payment`) are already in the audit log and are repeated here as a warning without any amount or id.
 */
export function createGatewayWebhookHandler(deps: {
  gateways: GatewayRegistry;
  service: Pick<PaymentGatewayService, "applyGatewayEvent">;
}): WebhookEventHandler {
  return async (ctx) => {
    const gateway = deps.gateways.get(ctx.event.providerKey);
    if (!gateway) throw new PermanentJobError("no payment gateway is registered for this provider");
    const ref = gateway.paymentRefOf(ctx.payload);
    if (ref === null) return;
    if (ref.length < 1 || ref.length > 200)
      throw new PermanentJobError("the payment reference of the event is not usable");
    try {
      const r = await deps.service.applyGatewayEvent(
        ctx.shopId,
        { providerKey: ctx.event.providerKey, externalPaymentId: ref },
        ctx.event.id,
      );
      if (!r.applied && (r.reason === "mismatch" || r.reason === "late_payment"))
        ctx.logger.warn(
          { reason: r.reason, provider: ctx.event.providerKey },
          "gateway event needs a person",
        );
    } catch (err) {
      if (err instanceof HttpError && (err.status === 502 || err.status === 409))
        throw new RetryLaterError(`gateway event: ${err.code}`);
      throw err;
    }
  };
}

/** One handler entry per registered gateway: the worker registers these with the same keys as the webhook providers. */
export function gatewayWebhookEntries(
  gateways: GatewayRegistry,
  service: Pick<PaymentGatewayService, "applyGatewayEvent">,
): WebhookHandlerEntry[] {
  return gateways
    .keys()
    .map((providerKey) => ({
      providerKey,
      handler: createGatewayWebhookHandler({ gateways, service }),
    }));
}

/** The API side: every gateway's webhook provider goes into the webhook registry (same keys). */
export function registerGatewayWebhooks(
  gateways: GatewayRegistry,
  target: Pick<WebhookRegistry, "register">,
): void {
  for (const key of gateways.keys()) {
    const g = gateways.get(key);
    if (g) target.register(g.webhook);
  }
}
