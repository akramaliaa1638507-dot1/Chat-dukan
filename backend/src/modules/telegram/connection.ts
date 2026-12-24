import type { ConnectTelegramRequest, TelegramConnectionState } from "@chatdukan/shared";
import { writeAudit } from "../../audit/audit-log.js";
import type { TxRunner } from "../../db/pool.js";
import { HttpError } from "../../problem.js";
import type { CredentialStore } from "../../secrets/credentials.js";
import { botIdOfToken, isBotToken } from "./api.js";
import { TelegramError } from "./client.js";
import type { TelegramClient } from "./client.js";
import { BotTakenError } from "./connection-repo.js";
import type { TelegramAccountRow, TelegramConnectionRepo } from "./connection-repo.js";
import { loadTelegramCredentials, serializeTelegramCredentials } from "./credentials.js";
import { TELEGRAM_PROVIDER_KEY } from "./provider.js";
import { generateWebhookSecret } from "./secret.js";

export interface TelegramConnectionService {
  state(userId: string, shop: { id: string }): Promise<TelegramConnectionState>;
  connect(
    userId: string,
    shop: { id: string },
    body: ConnectTelegramRequest,
    requestId?: string,
  ): Promise<TelegramConnectionState>;
  disconnect(
    userId: string,
    shop: { id: string },
    requestId?: string,
  ): Promise<TelegramConnectionState>;
}

const unavailable = <T extends object>(): T =>
  new Proxy({} as T, {
    get: () => () =>
      Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured")),
  });
export const unavailableTelegramConnectionService: TelegramConnectionService =
  unavailable<TelegramConnectionService>();

const text = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);
const ACTIVE = new Set(["pending", "connected", "error"]);

function view(rows: TelegramAccountRow[], configured: boolean): TelegramConnectionState {
  return {
    configured,
    accounts: rows.map((r) => ({
      id: r.id,
      status: r.status,
      bot_username: text(r.capabilities["bot_username"]),
      bot_name: text(r.capabilities["bot_name"]),
      last_error: r.last_error,
    })),
  };
}

/**
 * Connecting a shop's own Telegram bot (phase 167, docs/14). Needs integrations.manage (the route checks it). One bot per shop. Order of work, and why:
 *  1. check the token's shape (no call yet) and ask Telegram `getMe` (an outside call, no transaction open): the answer must be a bot whose id equals the id in the token;
 *  2. one short transaction: the account row (pending) and an audit row; a bot of another shop stops here (409);
 *  3. store the token and a NEW webhook secret encrypted (the previous secret is kept for the requests already on their way);
 *  4. `setWebhook` (outside call). If it fails the account goes to `error` with a short code and the merchant can press connect again: the same bot is the same row;
 *  5. one short transaction: connected and an audit row. Only a connected account receives messages (the webhook framework resolves connected accounts only).
 * The token and the secret are never returned, logged or audited. The webhook address is `<public api address>/v1/webhooks/telegram`.
 */
export function createTelegramConnectionService(deps: {
  tx: TxRunner;
  repo: TelegramConnectionRepo;
  client: TelegramClient | null;
  credentials: CredentialStore | null;
  /** The public HTTPS address of this API (config PUBLIC_API_URL), without a trailing slash. Null: connecting is not set up. */
  publicApiUrl: string | null;
}): TelegramConnectionService {
  const { tx, repo, client, credentials, publicApiUrl } = deps;
  const configured = client !== null && credentials !== null && publicApiUrl !== null;
  const list = (userId: string, shopId: string) =>
    tx.inShopTx(userId, shopId, (q) => repo.list(q, shopId));
  const webhookUrl = (): string =>
    `${(publicApiUrl ?? "").replace(/\/+$/, "")}/v1/webhooks/${TELEGRAM_PROVIDER_KEY}`;

  return {
    async state(userId, shop) {
      return view(await list(userId, shop.id), configured);
    },

    async connect(userId, shop, body, requestId) {
      if (!client || !credentials || publicApiUrl === null)
        throw new HttpError(
          503,
          "telegram_not_configured",
          "Telegram connection is not set up on this server",
        );
      const token = body.bot_token;
      const botId = isBotToken(token) ? botIdOfToken(token) : null;
      if (botId === null)
        throw new HttpError(422, "telegram_token_invalid", "That is not a Telegram bot token");
      const actor = { type: "user", id: userId } as const;

      const existing = await list(userId, shop.id);
      if (existing.some((a) => ACTIVE.has(a.status) && a.external_account_id !== botId))
        throw new HttpError(
          409,
          "telegram_shop_has_bot",
          "This shop already has a Telegram bot; disconnect it first",
        );

      let info;
      try {
        info = await client.getMe(token);
        if (info.id !== botId) throw new TelegramError("rejected", "token_mismatch", null);
      } catch (err) {
        throw mapTelegram(err);
      }

      let accountId: string;
      try {
        accountId = await tx.inShopTx(userId, shop.id, async (q) => {
          const id = await repo.upsertPending(q, shop.id, botId, {
            bot_username: info.username,
            bot_name: info.name,
          });
          await writeAudit(q, {
            shopId: shop.id,
            actor,
            action: "telegram.connect_started",
            entityType: "integration_account",
            entityId: id,
            // Labels only: no token, no secret, no bot name.
            after: { provider: "telegram", status: "pending" },
            ...(requestId ? { requestId } : {}),
          });
          return id;
        });
      } catch (err) {
        if (err instanceof BotTakenError)
          throw new HttpError(
            409,
            "telegram_bot_taken",
            "This bot is already connected to another shop",
          );
        throw err;
      }

      const old = await loadTelegramCredentials(credentials, shop.id, accountId);
      const secret = generateWebhookSecret(botId);
      await credentials.put(
        shop.id,
        accountId,
        serializeTelegramCredentials({
          botToken: token,
          webhookSecret: secret,
          previousWebhookSecret: old?.webhookSecret ?? null,
        }),
        actor,
        requestId,
      );

      try {
        await client.setWebhook(token, webhookUrl(), secret);
      } catch (err) {
        await tx.inShopTx(userId, shop.id, (q) =>
          repo.setStatus(q, shop.id, accountId, "error", "webhook_failed"),
        );
        throw mapTelegram(err);
      }

      await tx.inShopTx(userId, shop.id, async (q) => {
        await repo.setStatus(q, shop.id, accountId, "connected", null);
        await writeAudit(q, {
          shopId: shop.id,
          actor,
          action: "telegram.connect",
          entityType: "integration_account",
          entityId: accountId,
          after: { provider: "telegram", status: "connected" },
          ...(requestId ? { requestId } : {}),
        });
      });
      return view(await list(userId, shop.id), configured);
    },

    async disconnect(userId, shop, requestId) {
      const actor = { type: "user", id: userId } as const;
      const rows = (await list(userId, shop.id)).filter(
        (a) => ACTIVE.has(a.status) || a.status === "disabled",
      );
      for (const a of rows) {
        // Best effort: stop Telegram from calling us. A failure here must not keep the shop from disconnecting (the secret is revoked below, so every request is refused anyway).
        if (client && credentials) {
          try {
            const c = await loadTelegramCredentials(credentials, shop.id, a.id);
            if (c) await client.deleteWebhook(c.botToken);
          } catch {
            /* the revoke below is what makes the connection safe */
          }
        }
        if (credentials) await credentials.revoke(shop.id, a.id, actor, requestId);
        await tx.inShopTx(userId, shop.id, async (q) => {
          await repo.setStatus(q, shop.id, a.id, "revoked", null);
          await writeAudit(q, {
            shopId: shop.id,
            actor,
            action: "telegram.disconnect",
            entityType: "integration_account",
            entityId: a.id,
            after: { provider: "telegram", status: "revoked" },
            ...(requestId ? { requestId } : {}),
          });
        });
      }
      return view(await list(userId, shop.id), configured);
    },
  };
}

function mapTelegram(err: unknown): unknown {
  if (err instanceof TelegramError) {
    if (err.kind === "rejected") {
      return err.reason === "bad_token" ||
        err.reason === "token_mismatch" ||
        err.reason === "not_a_bot"
        ? new HttpError(422, "telegram_token_rejected", "Telegram did not accept this bot token")
        : new HttpError(422, "telegram_rejected", "Telegram did not accept the request");
    }
    return new HttpError(502, "telegram_unavailable", "Telegram could not be reached");
  }
  return err;
}
