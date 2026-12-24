import type { WhatsAppTemplateStatus } from "./map.js";
import type { Queryable } from "../../db/pool.js";

export interface TemplateRow {
  id: string;
  integration_account_id: string;
  name: string;
  language_code: string;
  category: "utility" | "marketing" | "authentication";
  body: string;
  status: WhatsAppTemplateStatus;
  rejected_reason: string | null;
  external_id: string | null;
  created_at: Date | string;
}

export interface NewTemplate {
  integrationAccountId: string;
  name: string;
  language_code: string;
  category: TemplateRow["category"];
  body: string;
  status: WhatsAppTemplateStatus;
  external_id: string;
}

/** The same name and language already exists for this number. */
export class TemplateExistsError extends Error {
  override readonly name = "TemplateExistsError";
  constructor() {
    super("a template with this name and language already exists");
  }
}

/** Runs on the Queryable of a shop transaction: row level security shows this shop's rows only. */
export interface TemplatesRepo {
  list(q: Queryable, shopId: string): Promise<TemplateRow[]>;
  get(q: Queryable, shopId: string, id: string): Promise<TemplateRow | null>;
  exists(
    q: Queryable,
    shopId: string,
    accountId: string,
    name: string,
    language: string,
  ): Promise<boolean>;
  /** Throws TemplateExistsError. */
  insert(q: Queryable, shopId: string, t: NewTemplate): Promise<TemplateRow>;
  /** Updates the status of the template with this name and language of this number, from what Meta says. False when we have no such template. */
  applyRemote(
    q: Queryable,
    shopId: string,
    accountId: string,
    remote: {
      name: string;
      language: string;
      status: WhatsAppTemplateStatus;
      reason: string | null;
      externalId: string;
    },
  ): Promise<boolean>;
}

const COLUMNS =
  "id, integration_account_id, name, language_code, category, body, status, rejected_reason, external_id, created_at";

export const pgTemplatesRepo: TemplatesRepo = {
  async list(q, shopId) {
    const { rows } = await q.query<TemplateRow>(
      `select ${COLUMNS} from public.whatsapp_templates where shop_id = $1 order by created_at desc, id`,
      [shopId],
    );
    return rows;
  },

  async get(q, shopId, id) {
    const { rows } = await q.query<TemplateRow>(
      `select ${COLUMNS} from public.whatsapp_templates where shop_id = $1 and id = $2`,
      [shopId, id],
    );
    return rows[0] ?? null;
  },

  async exists(q, shopId, accountId, name, language) {
    const { rows } = await q.query(
      "select 1 from public.whatsapp_templates where shop_id = $1 and integration_account_id = $2 and name = $3 and language_code = $4",
      [shopId, accountId, name, language],
    );
    return rows.length > 0;
  },

  async insert(q, shopId, t) {
    try {
      const { rows } = await q.query<TemplateRow>(
        `insert into public.whatsapp_templates (shop_id, integration_account_id, name, language_code, category, body, status, external_id)
         values ($1, $2, $3, $4, $5, $6, $7, $8) returning ${COLUMNS}`,
        [
          shopId,
          t.integrationAccountId,
          t.name,
          t.language_code,
          t.category,
          t.body,
          t.status,
          t.external_id,
        ],
      );
      return rows[0] as TemplateRow;
    } catch (err) {
      if (typeof err === "object" && err !== null && (err as { code?: string }).code === "23505")
        throw new TemplateExistsError();
      throw err;
    }
  },

  async applyRemote(q, shopId, accountId, r) {
    const res = await q.query(
      `update public.whatsapp_templates
          set status = $5, rejected_reason = $6, external_id = $7
        where shop_id = $1 and integration_account_id = $2 and name = $3 and language_code = $4`,
      [
        shopId,
        accountId,
        r.name,
        r.language,
        r.status,
        r.reason === null ? null : r.reason.slice(0, 200),
        r.externalId,
      ],
    );
    return (res.rowCount ?? 0) > 0;
  },
};
