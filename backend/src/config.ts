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
    LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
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
    /** Phase 185: the public Shopify app (Dev Dashboard). The secret also signs every webhook. Set both or neither. */
    SHOPIFY_CLIENT_ID: emptyToUndefined(z.string().min(10).max(100).optional()),
    SHOPIFY_CLIENT_SECRET: emptyToUndefined(z.string().min(16).max(200).optional()),
    /** Phase 200: the OAuth web client in Google Cloud (Google Sheets). SECRET: deployment environment only. Set both or neither. */
    GOOGLE_CLIENT_ID: emptyToUndefined(z.string().min(10).max(200).optional()),
    GOOGLE_CLIENT_SECRET: emptyToUndefined(z.string().min(16).max(200).optional()),
    /** Phase 167: the public HTTPS address of this API (for example https://api.example.com). Telegram calls `<it>/webhooks/telegram`. Without it a shop cannot connect a Telegram bot. */
    PUBLIC_API_URL: emptyToUndefined(z.string().url().refine((u) => u.startsWith("https://"), { message: "PUBLIC_API_URL must be https" }).optional()),
    WHATSAPP_VERIFY_TOKEN: emptyToUndefined(z.string().min(16).optional()),
    /** Webhook handshake of Messenger and Instagram (phase 221). */
    META_VERIFY_TOKEN: emptyToUndefined(z.string().min(16).optional()),
    /** Our Paddle webhook secret for subscriptions (phase 234); several, comma separated, while changing it. */
    WEBHOOK_SECRET_PADDLE: emptyToUndefined(z.string().optional()),
    /** Shown to shop owners: where to send our fee by hand (phase 238). Empty: not offered. */
    BILLING_MANUAL_INSTRUCTIONS: emptyToUndefined(z.string().max(600).optional()),
    /** Paddle API key (phase 235). SECRET. Without it no payment link can be made. */
    PADDLE_API_KEY: emptyToUndefined(z.string().min(16).optional()),
    PADDLE_ENVIRONMENT: emptyToUndefined(z.enum(["sandbox", "live"]).optional()),
    /**
     * Keys of the AI providers (phase 24A). SECRETS: only in the deployment environment of the process that makes AI calls (the worker), never in
     * git, never in the browser or the mobile app. A provider without a key is not registered: a route that names it uses its fallback. With no
     * key at all no AI call is made and the worker says so once at start.
     */
    OPENAI_API_KEY: emptyToUndefined(z.string().min(20).optional()),
    ANTHROPIC_API_KEY: emptyToUndefined(z.string().min(20).optional()),
    GEMINI_API_KEY: emptyToUndefined(z.string().min(20).optional()),
    /**
     * STAGING ONLY, for the load test of docs/03 item 8 scenario (c) (phase 152). When set, every call to OpenAI, Anthropic and Gemini goes to this address
     * (keeping its path and query) instead of the real provider, so a slow or failing provider can be simulated by loadtests/mock-provider. Refused in production.
     * Example: http://127.0.0.1:8089. Use dummy API keys of 20 or more characters with it.
     */
    AI_PROVIDER_BASE_URL_OVERRIDE: emptyToUndefined(z.string().url().optional()),
    /**
     * Notifications outside the app (phase 23-3). SENDGRID_API_KEY and EMAIL_FROM (an address SendGrid has verified as a sender) must BOTH
     * be set for email to be sent; without them no email is sent and the worker says so once at start. SECRETS: only in the deployment
     * environment of the worker. EXPO_ACCESS_TOKEN is optional (Expo's push service also works without it); set it when Expo's
     * enhanced push security is on.
     */
    SENDGRID_API_KEY: emptyToUndefined(z.string().min(20).optional()),
    EMAIL_FROM: emptyToUndefined(z.string().email().optional()),
    /** Order SMS (phase 216), worker only. All three or nothing. */
    TWILIO_ACCOUNT_SID: emptyToUndefined(z.string().regex(/^AC[0-9a-fA-F]{32}$/).optional()),
    TWILIO_AUTH_TOKEN: emptyToUndefined(z.string().min(20).optional()),
    /** Plan limits are applied only when "true" (phase 228). Off until plans are ready. */
    BILLING_ENFORCED: emptyToUndefined(z.enum(["true", "false"]).optional()),
    TWILIO_SENDER: emptyToUndefined(z.string().min(1).max(40).optional()),
    /** Phase 206: the domain of the shop email addresses (docs/20). Empty: email replies stay queued. */
    EMAIL_INBOUND_DOMAIN: emptyToUndefined(z.string().min(3).max(200).optional()),
    /**
     * Phase 95: where the nightly platform reports and the alert about a failed report go (the company owner). Optional: without it (or without
     * SendGrid) the reports are made and stored but not emailed, and an alert is only a log line. It is the opt-in switch of the report emails.
     */
    PLATFORM_OWNER_EMAIL: emptyToUndefined(z.string().email().optional()),
    /** Phase 256: Sentry project address for server errors (API and worker). Empty: errors are only logged. */
    SENTRY_DSN: emptyToUndefined(z.string().url().optional()),
    EXPO_ACCESS_TOKEN: emptyToUndefined(z.string().min(20).optional()),
    /**
     * Connecting a shop's WhatsApp number with Meta's Embedded Signup (phase 22B). All three are needed, together with the app secret
     * WEBHOOK_SECRET_WHATSAPP and the secrets keys; without any of them the connect screen says "not set up". The App ID and the
     * configuration ID are public (they are in the page); the Graph version is written out on purpose (for example v23.0), never guessed.
     */
    META_APP_ID: emptyToUndefined(z.string().regex(/^[0-9]{5,30}$/).optional()),
    META_EMBEDDED_SIGNUP_CONFIG_ID: emptyToUndefined(z.string().regex(/^[0-9]{5,30}$/).optional()),
    META_GRAPH_VERSION: emptyToUndefined(z.string().regex(/^v[0-9]{1,2}\.[0-9]$/).optional()),
    /**
     * The service-role key of the Supabase project (phase 22F-2). It opens the PRIVATE bucket `customer-media` (customers' files): the
     * worker stores and deletes files with it, the API makes short links with it. A SECRET: set it only in the deployment environment
     * (API and worker), never in git, never in the browser or the mobile app. Without it (or without SUPABASE_URL) no file is downloaded,
     * no link is made, and the worker says so once at start.
     */
    SUPABASE_SERVICE_ROLE_KEY: emptyToUndefined(z.string().min(20).optional()),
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
      .transform((v) => v.split(",").map((x) => x.trim().toLowerCase()).filter((x) => x.length > 0)),
    /** Phase 33-2B-1: the most AI calls one shop may make in a minute, and one conversation in an hour. The gateway refuses the next call. */
    AI_SHOP_CALLS_PER_MINUTE: z.coerce.number().int().min(1).max(100_000).default(120),
    AI_CONVERSATION_CALLS_PER_HOUR: z.coerce.number().int().min(1).max(100_000).default(40),
    /** Phase 33-2B-2: how many call refusals by the rate limit in 10 minutes make the AI of that agent kind pause by itself. 0 turns the automatic pause off. */
    AI_AUTO_PAUSE_REFUSALS: z.coerce.number().int().min(0).max(100_000).default(50),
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
  .refine((c) => c.SECRETS_KEYS === undefined || c.SECRETS_ACTIVE_KEY === undefined || keyRingIsValid(c.SECRETS_KEYS, c.SECRETS_ACTIVE_KEY), {
    message: "SECRETS_KEYS or SECRETS_ACTIVE_KEY is not valid (format: id:version:base64 of 32 bytes; active: id:version)",
    path: ["SECRETS_KEYS"],
  })
  .refine((c) => c.AI_DISABLED_SCOPES.every((x) => ["all", "shops", "platform"].includes(x)), {
    message: "AI_DISABLED_SCOPES may only contain: all, shops, platform",
    path: ["AI_DISABLED_SCOPES"],
  })
  .refine((c) => c.NODE_ENV !== "production" || c.AI_PROVIDER_BASE_URL_OVERRIDE === undefined, {
    message: "AI_PROVIDER_BASE_URL_OVERRIDE cannot be set in production",
    path: ["AI_PROVIDER_BASE_URL_OVERRIDE"],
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
