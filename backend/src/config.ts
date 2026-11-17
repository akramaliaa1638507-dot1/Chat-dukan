import { isCountryCode } from "@chatdukan/shared";
import { z } from "zod";
import { parseKeyRing } from "./secrets/keyring.js";

/** An empty line in .env (for example SECRETS_KEYS=) means "not set". */
function emptyToUndefined<T extends z.ZodType>(schema: T) {
  return z.preprocess((v) => (v === "" ? undefined : v), schema);
}

function keyRingIsValid(keys: string, active: string): boolean {
  try {
    parseKeyRing(keys, active);
    return true;
  } catch {
    return false; // the message above is fixed on purpose: it must never echo any part of a key
  }
}

const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().min(1).max(65535).default(3001),
    LOG_LEVEL: z
      .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
      .default("info"),
    /** Browser origin allowed by CORS. Mobile does not use cookies or CORS. */
    WEB_ORIGIN: z.string().url().default("http://localhost:3000"),
    /** Supabase project URL, used to find the public keys that verify sign-in tokens. */
    SUPABASE_URL: z.string().url().optional(),
    /**
     * Postgres connection for the API. It MUST log in as the app_api role (never postgres or
     * service_role): that role is subject to row level security. The server refuses to start otherwise.
     */
    DATABASE_URL: z.string().url().optional(),
    /**
     * Postgres connection for the WORKER (the second service of the same code, `pnpm start:worker`). It MUST log in as the app_worker role
     * (migration 16 lets that role own the schema pgboss) and use the DIRECT Supabase connection, not the transaction pooler: pg-boss needs
     * a session connection. The API process never reads this. The worker refuses to start without it and refuses a role that skips row
     * level security.
     */
    WORKER_DATABASE_URL: z.string().url().optional(),
    /** Pause of the dispatcher after a round that found nothing, in milliseconds. */
    WORKER_DISPATCH_INTERVAL_MS: z.coerce.number().int().min(200).max(60_000).default(2000),
    /**
     * Countries switched on, comma separated ISO codes. This setting is still the ONLY switch: the
     * database column `countries.status` exists since phase 4B but the API does not read it yet
     * (it replaces this setting with the feature flags of phase 54). Enabling a country also needs
     * provider, legal and platform approval (brief 3.1), so the default is Pakistan only.
     */
    /**
     * Refuse API access (except GET /v1/me and /v1/me/security) while the account email is unconfirmed.
     * Supabase "Confirm email" should already stop unconfirmed sign-ins; this is the second lock.
     * Leave on in production. "false" exists only for local work without email.
     */
    REQUIRE_VERIFIED_EMAIL: z
      .enum(["true", "false"])
      .default("true")
      .transform((v) => v === "true"),
    /**
     * Master keys for encrypting integration secrets (docs/03 section 5). Format and how to make a key:
     * see backend/src/secrets/keyring.ts. Both values are secrets: set them only in the deployment
     * environment, never in git. Required in production; without them the secrets features stay off.
     */
    SECRETS_KEYS: emptyToUndefined(z.string().min(1).optional()),
    SECRETS_ACTIVE_KEY: emptyToUndefined(z.string().min(1).optional()),
    /**
     * Signs the visitor tokens of the website chat widget (phase 21). At least 32 characters, random, a secret: set it only in the
     * deployment environment, never in git. Without it the public chat routes answer 503. Changing it signs every visitor out.
     */
    WEB_CHAT_TOKEN_SECRET: emptyToUndefined(z.string().min(32).optional()),
    /**
     * The token Meta sends back when it checks the WhatsApp webhook address (phase 22A). You choose it (at least 16 random characters)
     * and type the same value into the Meta app's webhook settings. Without it the check answers 404. The app SECRET that signs every
     * event is NOT here: it is the variable WEBHOOK_SECRET_WHATSAPP (webhooks/secrets.ts).
     */
    WHATSAPP_VERIFY_TOKEN: emptyToUndefined(z.string().min(16).optional()),
    /**
     * Connecting a shop's WhatsApp number with Meta's Embedded Signup (phase 22B). All three are needed, together with the app secret
     * WEBHOOK_SECRET_WHATSAPP and the secrets keys; without any of them the connect screen says "not set up". The App ID and the
     * configuration ID are public (they are in the page); the Graph version is written out on purpose (for example v23.0), never guessed.
     */
    META_APP_ID: emptyToUndefined(
      z
        .string()
        .regex(/^[0-9]{5,30}$/)
        .optional(),
    ),
    META_EMBEDDED_SIGNUP_CONFIG_ID: emptyToUndefined(
      z
        .string()
        .regex(/^[0-9]{5,30}$/)
        .optional(),
    ),
    META_GRAPH_VERSION: emptyToUndefined(
      z
        .string()
        .regex(/^v[0-9]{1,2}\.[0-9]$/)
        .optional(),
    ),
    /**
     * How many reverse proxies sit in front of the API (Railway: usually 1, verify). Express then reads the
     * client address from X-Forwarded-For correctly. A wrong number breaks the per-IP limits: too low and
     * every client looks like the proxy, too high and a client can forge its own address.
     */
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
    /** Turn the rate limits off ONLY for local debugging. Production refuses "false". */
    RATE_LIMIT_ENABLED: z
      .enum(["true", "false"])
      .default("true")
      .transform((v) => v === "true"),
    /**
     * Emergency AI switch that does not depend on the database or the admin panel (docs/05 section 13 item 5).
     * Comma list of: all, shops, platform. Example: AI_DISABLED_SCOPES=all. Read when the process starts, so
     * changing it on the host restarts the service (that is how Railway applies variables).
     */
    AI_DISABLED_SCOPES: z
      .string()
      .default("")
      .transform((v) =>
        v
          .split(",")
          .map((x) => x.trim().toLowerCase())
          .filter((x) => x.length > 0),
      ),
    ENABLED_COUNTRIES: z
      .string()
      .default("PK")
      .transform((v) =>
        v
          .split(",")
          .map((x) => x.trim().toUpperCase())
          .filter((x) => x.length > 0),
      )
      .refine((codes) => codes.length > 0 && codes.every(isCountryCode), {
        message: "ENABLED_COUNTRIES must be a comma list of known country codes",
      }),
  })
  .refine((c) => (c.SECRETS_KEYS === undefined) === (c.SECRETS_ACTIVE_KEY === undefined), {
    message: "SECRETS_KEYS and SECRETS_ACTIVE_KEY must be set together",
    path: ["SECRETS_KEYS"],
  })
  .refine(
    (c) =>
      c.SECRETS_KEYS === undefined ||
      c.SECRETS_ACTIVE_KEY === undefined ||
      keyRingIsValid(c.SECRETS_KEYS, c.SECRETS_ACTIVE_KEY),
    {
      message:
        "SECRETS_KEYS or SECRETS_ACTIVE_KEY is not valid (format: id:version:base64 of 32 bytes; active: id:version)",
      path: ["SECRETS_KEYS"],
    },
  )
  .refine((c) => c.AI_DISABLED_SCOPES.every((x) => ["all", "shops", "platform"].includes(x)), {
    message: "AI_DISABLED_SCOPES may only contain: all, shops, platform",
    path: ["AI_DISABLED_SCOPES"],
  })
  .refine((c) => c.NODE_ENV !== "production" || c.RATE_LIMIT_ENABLED, {
    message: "RATE_LIMIT_ENABLED cannot be false in production",
    path: ["RATE_LIMIT_ENABLED"],
  })
  .refine((c) => c.NODE_ENV !== "production" || c.SECRETS_KEYS !== undefined, {
    message: "SECRETS_KEYS and SECRETS_ACTIVE_KEY are required in production",
    path: ["SECRETS_KEYS"],
  })
  .refine((c) => c.NODE_ENV !== "production" || c.SUPABASE_URL !== undefined, {
    message: "SUPABASE_URL is required in production",
    path: ["SUPABASE_URL"],
  })
  .refine((c) => c.NODE_ENV !== "production" || c.DATABASE_URL !== undefined, {
    message: "DATABASE_URL is required in production",
    path: ["DATABASE_URL"],
  });

export type Config = z.infer<typeof envSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return envSchema.parse(env);
}

export const APP_VERSION = "0.1.0";
