import type { Queryable } from "../db/pool.js";
import { TemplateExistsError } from "../modules/whatsapp-templates/repo.js";
import type {
  NewTemplate,
  TemplateRow,
  TemplatesRepo,
} from "../modules/whatsapp-templates/repo.js";
import type { WhatsAppTemplateStatus } from "../modules/whatsapp-templates/map.js";
import type { FakePrivacyEnv } from "./fake-privacy.js";

interface Row extends TemplateRow {
  shop_id: string;
}

/** In-memory stand-in for whatsapp_templates, used only in tests. State lives in the privacy environment so a failed transaction rolls it back. It does NOT test the SQL. */
export class FakeTemplates implements TemplatesRepo {
  private n = 0;
  constructor(private readonly env: FakePrivacyEnv) {}

  get rows(): Row[] {
    return (this.env.state["waTemplates"] ??= []) as Row[];
  }

  seed(
    shopId: string,
    accountId: string,
    o: Partial<Pick<TemplateRow, "name" | "language_code" | "body" | "status" | "category">> = {},
  ): Row {
    this.n += 1;
    const row: Row = {
      shop_id: shopId,
      id: `70000000-0000-4000-8000-${String(this.n).padStart(12, "0")}`,
      integration_account_id: accountId,
      name: o.name ?? `template_${this.n}`,
      language_code: o.language_code ?? "en",
      category: o.category ?? "utility",
      body: o.body ?? "Hello {{1}}",
      status: o.status ?? "approved",
      rejected_reason: null,
      external_id: `ext-${this.n}`,
      created_at: new Date(Date.UTC(2026, 10, 17, 10, 0, this.n)).toISOString(),
    };
    this.rows.push(row);
    return row;
  }

  list(_q: Queryable, shopId: string): Promise<TemplateRow[]> {
    return Promise.resolve(
      this.rows
        .filter((r) => r.shop_id === shopId)
        .map(({ shop_id: _s, ...rest }) => ({ ...rest })),
    );
  }
  get(_q: Queryable, shopId: string, id: string): Promise<TemplateRow | null> {
    const r = this.rows.find((x) => x.shop_id === shopId && x.id === id);
    if (!r) return Promise.resolve(null);
    const { shop_id: _s, ...rest } = r;
    return Promise.resolve({ ...rest });
  }
  exists(
    _q: Queryable,
    shopId: string,
    accountId: string,
    name: string,
    language: string,
  ): Promise<boolean> {
    return Promise.resolve(
      this.rows.some(
        (r) =>
          r.shop_id === shopId &&
          r.integration_account_id === accountId &&
          r.name === name &&
          r.language_code === language,
      ),
    );
  }
  insert(_q: Queryable, shopId: string, t: NewTemplate): Promise<TemplateRow> {
    if (
      this.rows.some(
        (r) =>
          r.shop_id === shopId &&
          r.integration_account_id === t.integrationAccountId &&
          r.name === t.name &&
          r.language_code === t.language_code,
      )
    ) {
      return Promise.reject(new TemplateExistsError());
    }
    const row = this.seed(shopId, t.integrationAccountId, {
      name: t.name,
      language_code: t.language_code,
      body: t.body,
      status: t.status,
      category: t.category,
    });
    row.external_id = t.external_id;
    const { shop_id: _s, ...rest } = row;
    return Promise.resolve({ ...rest });
  }
  applyRemote(
    _q: Queryable,
    shopId: string,
    accountId: string,
    r: {
      name: string;
      language: string;
      status: WhatsAppTemplateStatus;
      reason: string | null;
      externalId: string;
    },
  ): Promise<boolean> {
    const row = this.rows.find(
      (x) =>
        x.shop_id === shopId &&
        x.integration_account_id === accountId &&
        x.name === r.name &&
        x.language_code === r.language,
    );
    if (!row) return Promise.resolve(false);
    row.status = r.status;
    row.rejected_reason = r.reason;
    row.external_id = r.externalId;
    return Promise.resolve(true);
  }
}
