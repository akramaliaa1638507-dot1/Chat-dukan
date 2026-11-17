import type { WebhookSecretLookup } from "./provider.js";

export const MIN_WEBHOOK_SECRET_LENGTH = 16;

/** Where the framework gets the secrets to check signatures with. */
export interface WebhookSecretResolver extends WebhookSecretLookup {
  /** Secrets of a platform app (secretScope "app"), newest first. More than one allows rotation without downtime. Empty means none: the event is refused. */
  appSecrets(providerKey: string): Promise<Buffer[]>;
  /** Secrets of one shop's own account (secretScope "account"). Empty means none: the event is refused. */
  accountSecrets(account: {
    shopId: string;
    integrationAccountId: string;
    providerKey: string;
  }): Promise<Buffer[]>;
}

/**
 * App secrets come from the environment: WEBHOOK_SECRET_<PROVIDER KEY IN CAPITALS>, one or several values separated by commas
 * (the second is the previous secret during a rotation). A value shorter than 16 characters is ignored, so a placeholder can never
 * be accepted as a secret. A missing secret means every event of that provider is refused (fail closed).
 *
 * Account secrets belong in the encrypted credential store (phase 5). Reading them is wired by the first adapter that needs them;
 * until then this returns none, so an account-scoped provider refuses everything instead of guessing.
 */
export function envWebhookSecrets(
  env: Readonly<Record<string, string | undefined>>,
): WebhookSecretResolver {
  return {
    appSecrets(providerKey) {
      const raw = env[`WEBHOOK_SECRET_${providerKey.toUpperCase()}`];
      if (!raw) return Promise.resolve([]);
      const list = raw
        .split(",")
        .map((s) => s.trim())
        .filter((s) => s.length >= MIN_WEBHOOK_SECRET_LENGTH)
        .map((s) => Buffer.from(s, "utf8"));
      return Promise.resolve(list);
    },
    accountSecrets() {
      return Promise.resolve([]);
    },
  };
}
