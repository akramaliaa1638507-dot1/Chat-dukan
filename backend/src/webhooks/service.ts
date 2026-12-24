import { createHash } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import type { TxRunner } from "../db/pool.js";
import { HttpError } from "../problem.js";
import { WebhookParseError } from "./provider.js";
import type { ParsedWebhook, WebhookProvider } from "./provider.js";
import type { WebhookRegistry } from "./registry.js";
import type { WebhookInboxRepo } from "./repo.js";
import type { WebhookSecretResolver } from "./secrets.js";
import { verifyWebhook } from "./signature.js";

export type RejectReason =
  | "unknown_provider"
  | "no_secret"
  | "missing_signature"
  | "bad_signature"
  | "missing_timestamp"
  | "stale"
  | "unknown_account"
  | "account_mismatch"
  | "too_large";

export interface IngestInput {
  providerKey: string;
  /** The exact bytes received. Never a re-serialized JSON. */
  raw: Buffer;
  headers: IncomingHttpHeaders;
}

/** What happened to a verified event. All three are answered 200 to the provider (it must not retry what we hold). */
export type IngestOutcome =
  | { kind: "accepted"; id: string; resolved: true }
  | { kind: "unresolved"; id: string; resolved: false }
  | { kind: "duplicate"; id: string };

export interface WebhookIngestService {
  ingest(input: IngestInput): Promise<IngestOutcome>;
  /** GET verification. Null means "answer 404". */
  challenge(
    providerKey: string,
    query: Record<string, string | undefined>,
  ): Promise<{ status: number; body: string } | null>;
}

export const unavailableWebhookIngestService: WebhookIngestService = new Proxy(
  {} as WebhookIngestService,
  {
    get: () => () =>
      Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured")),
  },
);

export interface IngestLogger {
  warn(obj: Record<string, unknown>, msg: string): void;
  error(obj: Record<string, unknown>, msg: string): void;
}

/**
 * ONE answer for every refusal. A wrong signature, a stale timestamp, a missing secret and an unknown account are indistinguishable
 * to the caller; the reason goes to the log only. Nothing is stored for a refused event.
 */
const refused = () => new HttpError(401, "invalid_signature", "Invalid signature");
const notFound = () => new HttpError(404, "not_found", "Not found");

const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");

/**
 * The handler steps of docs/02 section 3, written once for every provider:
 *   1. size check (the route already capped the read)   2. verify authenticity on the RAW body, constant time, replay window
 *   3. only then parse   4. find the shop from the provider's account id   5. durable accept, duplicates are harmless
 * It never calls an outside service and never waits for heavy work. Processing is the worker's job (phase 18).
 */
export function createWebhookIngestService(deps: {
  tx: TxRunner;
  repo: WebhookInboxRepo;
  registry: WebhookRegistry;
  secrets: WebhookSecretResolver;
  logger?: IngestLogger;
  now?: () => number;
}): WebhookIngestService {
  const { tx, repo, registry, secrets, logger } = deps;
  const now = deps.now ?? Date.now;

  const reject = (provider: string, reason: RejectReason): HttpError => {
    logger?.warn({ provider, reason }, "webhook refused");
    return reason === "unknown_provider" ? notFound() : refused();
  };

  async function verifiedParse(
    provider: WebhookProvider,
    input: IngestInput,
  ): Promise<{
    parsed: ParsedWebhook;
    account: { integrationAccountId: string; shopId: string } | null;
  }> {
    if (input.raw.length > registry.bodyLimit(provider)) {
      logger?.warn(
        { provider: provider.key, reason: "too_large" satisfies RejectReason },
        "webhook refused",
      );
      throw new HttpError(413, "payload_too_large", "Payload too large");
    }

    let account: { integrationAccountId: string; shopId: string } | null = null;
    let claimed: string | null = null;
    let keys: Buffer[];

    if (provider.secretScope === "account") {
      // The claimed account only chooses WHICH secret to try. Unknown, ambiguous and unsigned are the same refusal.
      claimed = provider.peekAccount?.(input.raw, input.headers) ?? null;
      if (claimed === null || claimed.length === 0 || claimed.length > 200)
        throw reject(provider.key, "unknown_account");
      const found = await tx.inJobTx(null, (q) =>
        repo.resolveAccount(q, provider.key, claimed as string),
      );
      const only = found.length === 1 ? found[0] : undefined;
      if (!only) throw reject(provider.key, "unknown_account");
      account = { integrationAccountId: only.integration_account_id, shopId: only.shop_id };
      keys = await secrets.accountSecrets({
        shopId: only.shop_id,
        integrationAccountId: only.integration_account_id,
        providerKey: provider.key,
      });
    } else {
      keys = await secrets.appSecrets(provider.key);
    }

    const verdict = verifyWebhook(provider.scheme, keys, input.raw, input.headers, now());
    if (!verdict.ok) throw reject(provider.key, verdict.reason);

    let parsed: ParsedWebhook;
    try {
      parsed = provider.parse(input.raw, input.headers);
    } catch (err) {
      // Signed but not understood: nothing to store (no dedupe key, maybe not JSON). Loud log, no stored event.
      logger?.error(
        {
          provider: provider.key,
          reason: err instanceof WebhookParseError ? err.message : "parser failed",
        },
        "verified webhook could not be parsed",
      );
      throw new HttpError(400, "invalid_payload", "The event could not be read");
    }
    if (
      typeof parsed.eventType !== "string" ||
      parsed.eventType.length < 1 ||
      parsed.eventType.length > 100
    ) {
      logger?.error({ provider: provider.key }, "parser returned a bad event type");
      throw new HttpError(400, "invalid_payload", "The event could not be read");
    }
    if (
      parsed.dedupeKey !== null &&
      (typeof parsed.dedupeKey !== "string" ||
        parsed.dedupeKey.length < 1 ||
        parsed.dedupeKey.length > 200)
    ) {
      logger?.error({ provider: provider.key }, "parser returned a bad dedupe key");
      throw new HttpError(400, "invalid_payload", "The event could not be read");
    }
    // A signed body that names a DIFFERENT account than the header that picked the secret is not trusted.
    if (account && parsed.externalAccountId !== null && parsed.externalAccountId !== claimed)
      throw reject(provider.key, "account_mismatch");
    return { parsed, account };
  }

  return {
    async ingest(input) {
      const provider = registry.get(input.providerKey);
      if (!provider) throw reject(input.providerKey.slice(0, 40), "unknown_provider");

      const { parsed, account: knownAccount } = await verifiedParse(provider, input);
      const bodyHash = sha256(input.raw);
      // With a secret per account, the account id is put in front of the provider's event id by the framework: one shop's own signed
      // events can never take another shop's key (the table is unique per provider, across accounts).
      let dedupeKey = parsed.dedupeKey ?? `body:${bodyHash}`;
      if (provider.secretScope === "account" && knownAccount && parsed.dedupeKey !== null) {
        dedupeKey = `${knownAccount.integrationAccountId}:${parsed.dedupeKey}`;
        if (dedupeKey.length > 200)
          throw new HttpError(400, "invalid_payload", "The event could not be read");
      }
      const externalAccountId = knownAccount ? null : parsed.externalAccountId;

      // One short transaction: find the shop (if any), then write. No outside call inside it.
      return tx.inJobTx(null, async (q): Promise<IngestOutcome> => {
        let target = knownAccount;
        if (!target && externalAccountId !== null) {
          const found = await repo.resolveAccount(q, provider.key, externalAccountId);
          const only = found.length === 1 ? found[0] : undefined;
          if (only)
            target = { integrationAccountId: only.integration_account_id, shopId: only.shop_id };
          else if (found.length > 1)
            logger?.warn(
              { provider: provider.key },
              "provider account id is connected by more than one shop: event stored unresolved",
            );
        }
        const stored = await repo.accept(q, {
          providerKey: provider.key,
          dedupeKey,
          eventType: parsed.eventType,
          integrationAccountId: target?.integrationAccountId ?? null,
          shopId: target?.shopId ?? null,
          externalAccountId: knownAccount ? (parsed.externalAccountId ?? null) : externalAccountId,
          bodySha256: bodyHash,
          payload: parsed.payload,
          occurredAt: parsed.occurredAt,
        });
        if (!stored.inserted) return { kind: "duplicate", id: stored.id };
        return target
          ? { kind: "accepted", id: stored.id, resolved: true }
          : { kind: "unresolved", id: stored.id, resolved: false };
      });
    },

    async challenge(providerKey, query) {
      const provider = registry.get(providerKey);
      if (!provider?.challenge) return null;
      return provider.challenge(query, secrets);
    },
  };
}
