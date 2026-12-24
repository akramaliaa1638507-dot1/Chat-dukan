import type { ConnectWhatsAppRequest, WhatsAppConnectionState } from "@chatdukan/shared";
import { writeAudit } from "../../audit/audit-log.js";
import type { TxRunner } from "../../db/pool.js";
import { HttpError } from "../../problem.js";
import type { CredentialStore } from "../../secrets/credentials.js";
import { GraphError } from "./graph.js";
import type { GraphClient } from "./graph.js";
import { NumberTakenError } from "./repo.js";
import type { ConnectionRepo, WhatsAppAccountRow } from "./repo.js";

/** What the browser needs to open Meta's sign-up window. All three are public values (they are in the page anyway). */
export interface SignupSettings {
  appId: string;
  configId: string;
  graphVersion: string;
}

export interface WhatsAppConnectionService {
  state(userId: string, shop: { id: string }): Promise<WhatsAppConnectionState>;
  connect(
    userId: string,
    shop: { id: string },
    body: ConnectWhatsAppRequest,
    requestId?: string,
  ): Promise<WhatsAppConnectionState>;
}

const unavailable = <T extends object>(): T =>
  new Proxy({} as T, {
    get: () => () =>
      Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured")),
  });
export const unavailableWhatsAppConnectionService: WhatsAppConnectionService =
  unavailable<WhatsAppConnectionService>();

const text = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);

function view(rows: WhatsAppAccountRow[], signup: SignupSettings | null): WhatsAppConnectionState {
  return {
    configured: signup !== null,
    signup: signup
      ? { app_id: signup.appId, config_id: signup.configId, graph_version: signup.graphVersion }
      : null,
    accounts: rows.map((r) => ({
      id: r.id,
      status: r.status,
      phone: text(r.capabilities["display_phone_number"]),
      name: text(r.capabilities["verified_name"]),
      last_error: r.last_error,
    })),
  };
}

/**
 * Connecting a shop's WhatsApp number (phase 22B). Needs integrations.manage (the route checks it). Order of work, and why:
 *  1. exchange the browser's code for a token (no transaction open: an outside call);
 *  2. ask Meta which numbers that token reaches and require the sent number among them (the ids from the browser are only claims);
 *  3. one short transaction: the account row (pending) and an audit row; a number of another shop stops here (409);
 *  4. store the token encrypted (own audited transaction of the credential store);
 *  5. subscribe the app to the account (outside call). If it fails the account goes to `error` with a short code and the merchant can
 *     press connect again: the same number of the same shop is the same row, so a retry is harmless;
 *  6. one short transaction: connected and an audit row.
 * The token is never returned, logged or audited. The app secret never leaves the graph client.
 */
export function createWhatsAppConnectionService(deps: {
  tx: TxRunner;
  repo: ConnectionRepo;
  graph: GraphClient | null;
  credentials: CredentialStore | null;
  signup: SignupSettings | null;
}): WhatsAppConnectionService {
  const { tx, repo, graph, credentials, signup } = deps;
  const list = (userId: string, shopId: string) =>
    tx.inShopTx(userId, shopId, (q) => repo.list(q, shopId));

  return {
    async state(userId, shop) {
      return view(await list(userId, shop.id), credentials ? signup : null);
    },

    async connect(userId, shop, body, requestId) {
      if (!graph || !credentials || !signup)
        throw new HttpError(
          503,
          "whatsapp_not_configured",
          "WhatsApp connection is not set up on this server",
        );
      const actor = { type: "user", id: userId } as const;

      let token: string;
      let phone: { display_phone_number: string | null; verified_name: string | null };
      try {
        token = await graph.exchangeCode(body.code);
        const found = (await graph.phoneNumbers(token, body.waba_id)).find(
          (p) => p.id === body.phone_number_id,
        );
        if (!found)
          throw new HttpError(
            422,
            "whatsapp_number_not_found",
            "That number is not in the authorized account",
          );
        phone = found;
      } catch (err) {
        throw mapGraph(err);
      }

      let accountId: string;
      try {
        accountId = await tx.inShopTx(userId, shop.id, async (q) => {
          const id = await repo.upsertPending(q, shop.id, body.phone_number_id, {
            waba_id: body.waba_id,
            display_phone_number: phone.display_phone_number,
            verified_name: phone.verified_name,
          });
          await writeAudit(q, {
            shopId: shop.id,
            actor,
            action: "whatsapp.connect_started",
            entityType: "integration_account",
            entityId: id,
            // Labels only: no token, no phone number.
            after: { provider: "whatsapp", status: "pending" },
            ...(requestId ? { requestId } : {}),
          });
          return id;
        });
      } catch (err) {
        if (err instanceof NumberTakenError)
          throw new HttpError(
            409,
            "whatsapp_number_taken",
            "This number is already connected to another shop",
          );
        throw err;
      }

      await credentials.put(shop.id, accountId, token, actor, requestId);

      try {
        await graph.subscribeApp(token, body.waba_id);
      } catch (err) {
        await tx.inShopTx(userId, shop.id, (q) =>
          repo.setStatus(q, shop.id, accountId, "error", "subscribe_failed"),
        );
        throw mapGraph(err);
      }

      await tx.inShopTx(userId, shop.id, async (q) => {
        await repo.setStatus(q, shop.id, accountId, "connected", null);
        await writeAudit(q, {
          shopId: shop.id,
          actor,
          action: "whatsapp.connect",
          entityType: "integration_account",
          entityId: accountId,
          after: { provider: "whatsapp", status: "connected" },
          ...(requestId ? { requestId } : {}),
        });
      });
      return view(await list(userId, shop.id), signup);
    },
  };
}

function mapGraph(err: unknown): unknown {
  if (err instanceof GraphError) {
    return err.kind === "rejected"
      ? new HttpError(422, "whatsapp_rejected", "WhatsApp did not accept the sign-up")
      : new HttpError(502, "whatsapp_unavailable", "WhatsApp could not be reached");
  }
  return err;
}
