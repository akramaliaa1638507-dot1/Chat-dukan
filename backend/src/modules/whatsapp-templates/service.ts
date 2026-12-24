import { templateVariableCount } from "@chatdukan/shared";
import type {
  CreateWhatsAppTemplateRequest,
  WhatsAppTemplate,
  WhatsAppTemplates,
} from "@chatdukan/shared";
import { writeAudit } from "../../audit/audit-log.js";
import type { TxRunner } from "../../db/pool.js";
import { HttpError } from "../../problem.js";
import type { CredentialStore } from "../../secrets/credentials.js";
import { GraphError } from "../whatsapp-connection/graph.js";
import type { GraphClient } from "../whatsapp-connection/graph.js";
import type { ConnectionRepo, WhatsAppAccountRow } from "../whatsapp-connection/repo.js";
import { templateStatusFromMeta } from "./map.js";
import { TemplateExistsError } from "./repo.js";
import type { TemplateRow, TemplatesRepo } from "./repo.js";

export interface WhatsAppTemplatesService {
  list(userId: string, shop: { id: string }): Promise<WhatsAppTemplates>;
  /** Phase 22E: only the approved templates, for the picker in the inbox (needs messages.send, not integrations.manage). */
  listApproved(userId: string, shop: { id: string }): Promise<WhatsAppTemplates>;
  create(
    userId: string,
    shop: { id: string },
    body: CreateWhatsAppTemplateRequest,
    requestId?: string,
  ): Promise<WhatsAppTemplates>;
  sync(userId: string, shop: { id: string }): Promise<WhatsAppTemplates>;
}

const unavailable = <T extends object>(): T =>
  new Proxy({} as T, {
    get: () => () =>
      Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured")),
  });
export const unavailableWhatsAppTemplatesService: WhatsAppTemplatesService =
  unavailable<WhatsAppTemplatesService>();

function view(t: TemplateRow): WhatsAppTemplate {
  return {
    id: t.id,
    name: t.name,
    language_code: t.language_code,
    category: t.category,
    body: t.body,
    variables: templateVariableCount(t.body) ?? 0,
    status: t.status,
    rejected_reason: t.rejected_reason,
    created_at: t.created_at instanceof Date ? t.created_at.toISOString() : t.created_at,
  };
}

function mapGraph(err: unknown): unknown {
  if (err instanceof GraphError) {
    return err.kind === "rejected"
      ? new HttpError(422, "whatsapp_rejected", "WhatsApp did not accept the request")
      : new HttpError(502, "whatsapp_unavailable", "WhatsApp could not be reached");
  }
  return err;
}

/**
 * Templates of a shop's connected WhatsApp number (phase 22D). Needs integrations.manage (the route checks it). Meta decides whether a
 * template is approved: we send it, store it as `pending`, and learn the answer by `sync` (the webhook field for template status has no
 * number in it, so it cannot be matched to a shop yet: brief item 217). No outside call runs inside a database transaction; the token comes
 * from the credential store and is never returned, logged or audited.
 */
export function createWhatsAppTemplatesService(deps: {
  tx: TxRunner;
  repo: TemplatesRepo;
  accounts: ConnectionRepo;
  graph: GraphClient | null;
  credentials: CredentialStore | null;
}): WhatsAppTemplatesService {
  const { tx, repo, accounts, graph, credentials } = deps;
  const list = (userId: string, shopId: string) =>
    tx.inShopTx(userId, shopId, async (q) => ({
      templates: (await repo.list(q, shopId)).map(view),
    }));

  /** The shop's connected number and its Meta account id, or the error to answer. */
  async function connected(
    userId: string,
    shopId: string,
  ): Promise<{ account: WhatsAppAccountRow; wabaId: string }> {
    const rows = await tx.inShopTx(userId, shopId, (q) => accounts.list(q, shopId));
    const account = rows.find((r) => r.status === "connected");
    const wabaId = account?.capabilities["waba_id"];
    if (!account || typeof wabaId !== "string")
      throw new HttpError(409, "whatsapp_not_connected", "No WhatsApp number is connected");
    return { account, wabaId };
  }

  async function tokenOf(userId: string, shopId: string, accountId: string): Promise<string> {
    if (!credentials)
      throw new HttpError(503, "whatsapp_not_configured", "WhatsApp is not set up on this server");
    const token = await credentials.get(shopId, accountId, { type: "user", id: userId });
    if (!token)
      throw new HttpError(409, "whatsapp_not_connected", "No WhatsApp number is connected");
    return token;
  }

  return {
    list: (userId, shop) => list(userId, shop.id),

    async listApproved(userId, shop) {
      const all = await list(userId, shop.id);
      return { templates: all.templates.filter((t) => t.status === "approved") };
    },

    async create(userId, shop, body, requestId) {
      if (!graph || !credentials)
        throw new HttpError(
          503,
          "whatsapp_not_configured",
          "WhatsApp is not set up on this server",
        );
      const { account, wabaId } = await connected(userId, shop.id);
      const taken = await tx.inShopTx(userId, shop.id, (q) =>
        repo.exists(q, shop.id, account.id, body.name, body.language_code),
      );
      if (taken)
        throw new HttpError(
          409,
          "whatsapp_template_exists",
          "A template with this name and language already exists",
        );
      const token = await tokenOf(userId, shop.id, account.id);

      let remote: { id: string; status: string };
      try {
        remote = await graph.createTemplate(token, wabaId, {
          name: body.name,
          language: body.language_code,
          category: body.category,
          body: body.body,
          examples: body.examples,
        });
      } catch (err) {
        throw mapGraph(err);
      }

      try {
        await tx.inShopTx(userId, shop.id, async (q) => {
          const row = await repo.insert(q, shop.id, {
            integrationAccountId: account.id,
            name: body.name,
            language_code: body.language_code,
            category: body.category,
            body: body.body,
            status: templateStatusFromMeta(remote.status),
            external_id: remote.id,
          });
          await writeAudit(q, {
            shopId: shop.id,
            actor: { type: "user", id: userId },
            action: "whatsapp.template_create",
            entityType: "whatsapp_template",
            entityId: row.id,
            // Labels only: no text of the template, no token.
            after: { name: body.name, language: body.language_code, category: body.category },
            ...(requestId ? { requestId } : {}),
          });
        });
      } catch (err) {
        if (err instanceof TemplateExistsError)
          throw new HttpError(
            409,
            "whatsapp_template_exists",
            "A template with this name and language already exists",
          );
        throw err;
      }
      return list(userId, shop.id);
    },

    async sync(userId, shop) {
      if (!graph || !credentials)
        throw new HttpError(
          503,
          "whatsapp_not_configured",
          "WhatsApp is not set up on this server",
        );
      const { account, wabaId } = await connected(userId, shop.id);
      const token = await tokenOf(userId, shop.id, account.id);
      let remote;
      try {
        remote = await graph.listTemplates(token, wabaId);
      } catch (err) {
        throw mapGraph(err);
      }
      await tx.inShopTx(userId, shop.id, async (q) => {
        for (const r of remote) {
          await repo.applyRemote(q, shop.id, account.id, {
            name: r.name,
            language: r.language,
            status: templateStatusFromMeta(r.status),
            reason: r.rejected_reason,
            externalId: r.id,
          });
        }
      });
      return list(userId, shop.id);
    },
  };
}
