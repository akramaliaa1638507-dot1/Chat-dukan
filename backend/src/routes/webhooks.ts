import express, { Router } from "express";
import type { RequestHandler } from "express";
import { HttpError } from "../problem.js";
import type { BillingWebhookService } from "../modules/billing/webhook.js";
import { WOOCOMMERCE_PROVIDER_KEY, isWooPing } from "../modules/woocommerce/provider.js";
import type { WebhookIngestService } from "../webhooks/service.js";

/** One read, one limit. A provider that wants more asks for it in its own registration (never above 1 MiB, see webhooks/provider.ts). */
const READ_LIMIT_BYTES = 1024 * 1024;

/**
 * Mounted at /webhooks, BEFORE the global per-IP limit and BEFORE every JSON parser (app.ts). A provider calls it with no sign-in, so:
 *  - the body is read RAW (the signature covers exact bytes; a re-serialized JSON would never match), capped at 1 MiB;
 *  - nothing is read or trusted from the URL except the provider key; the shop is found from the provider's own account id AFTER the
 *    signature checked out (webhooks/service.ts);
 *  - refusals count against the sender's failure budget (limits.webhookFailures); normal traffic is never counted against it, and the
 *    global per-IP limit does not apply, because a provider sends many events from few addresses;
 *  - the answer is 200 only after the event is stored; duplicates and unresolved events also get 200 (the provider must stop retrying).
 */
export function webhooksRouter(ingest: WebhookIngestService, limits: { webhook: RequestHandler; webhookFailures: RequestHandler }, billing: BillingWebhookService): Router {
  const router = Router();
  const rawBody = express.raw({ type: () => true, limit: READ_LIMIT_BYTES });

  // Phase 234: our own subscription billing. The same raw body and limits; no shop inbox, because the account is ours.
  router.post("/billing/:provider", limits.webhookFailures, limits.webhook, rawBody, async (req, res) => {
    const raw = Buffer.isBuffer(req.body) ? (req.body as Buffer) : Buffer.alloc(0);
    try {
      await billing.receive(String(req.params["provider"]), raw, req.headers);
    } catch (err) {
      if (err instanceof HttpError && (err.status === 401 || err.status === 404)) res.locals["webhookRejected"] = true;
      throw err;
    }
    res.setHeader("Cache-Control", "no-store");
    res.status(200).json({ received: true });
  });

  router.post("/:provider", limits.webhookFailures, limits.webhook, rawBody, async (req, res) => {
    const providerKey = String(req.params["provider"]);
    const raw = Buffer.isBuffer(req.body) ? (req.body as Buffer) : Buffer.alloc(0);
    // WooCommerce tests a new webhook with an unsigned call; it must get 200 and nothing is stored (docs/18).
    if (providerKey === WOOCOMMERCE_PROVIDER_KEY && isWooPing(raw)) {
      res.status(200).json({ received: true });
      return;
    }
    try {
      await ingest.ingest({ providerKey, raw, headers: req.headers });
    } catch (err) {
      // 401 and 404 are "this sender is not who it says" or "no such provider": they use up the sender's failure budget.
      if (err instanceof HttpError && (err.status === 401 || err.status === 404)) res.locals["webhookRejected"] = true;
      throw err;
    }
    res.setHeader("Cache-Control", "no-store");
    res.status(200).json({ received: true });
  });

  router.get("/:provider", limits.webhookFailures, limits.webhook, async (req, res) => {
    const query: Record<string, string | undefined> = {};
    for (const [k, v] of Object.entries(req.query)) if (typeof v === "string") query[k] = v;
    const answer = await ingest.challenge(String(req.params["provider"]), query);
    if (!answer) {
      res.locals["webhookRejected"] = true;
      throw new HttpError(404, "not_found", "Not found");
    }
    res.setHeader("Cache-Control", "no-store");
    res.status(answer.status).type("text/plain").send(answer.body);
  });

  return router;
}
