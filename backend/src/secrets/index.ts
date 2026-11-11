import type { Config } from "../config.js";
import { parseKeyRing } from "./keyring.js";
import type { KeyRing } from "./keyring.js";

export * from "./keyring.js";
export * from "./envelope.js";
export * from "./credentials.js";

/** The key ring from the environment, or null when no keys are configured (allowed outside production). */
export function keyRingFromConfig(config: Config): KeyRing | null {
  if (config.SECRETS_KEYS === undefined || config.SECRETS_ACTIVE_KEY === undefined) return null;
  return parseKeyRing(config.SECRETS_KEYS, config.SECRETS_ACTIVE_KEY);
}
