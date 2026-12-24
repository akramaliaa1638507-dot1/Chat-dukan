import type { Queryable } from "../db/pool.js";
import type {
  GraphClient,
  GraphPhone,
  GraphTemplate,
  NewGraphTemplate,
} from "../modules/whatsapp-connection/graph.js";
import { NumberTakenError } from "../modules/whatsapp-connection/repo.js";
import type {
  ConnectionRepo,
  WhatsAppAccountRow,
  WhatsAppAccountStatus,
  WhatsAppCapabilities,
} from "../modules/whatsapp-connection/repo.js";
import type { CredentialActor, CredentialStore } from "../secrets/credentials.js";
import type { FakePrivacyEnv } from "./fake-privacy.js";

interface Row extends WhatsAppAccountRow {
  shop_id: string;
}

/**
 * In-memory stand-in for integration_accounts as far as phase 22B uses it, used only in tests. It keeps the two rules the code relies on:
 * the same shop and number is the same row, and a number that another shop has in pending, connected or error state is refused (the partial
 * unique index of migration 20). State lives in the privacy environment so a failed transaction rolls it back. It does NOT test the SQL.
 */
export class FakeWhatsAppAccounts implements ConnectionRepo {
  private n = 0;
  constructor(private readonly env: FakePrivacyEnv) {}

  get rows(): Row[] {
    return (this.env.state["waAccounts"] ??= []) as Row[];
  }

  seed(shopId: string, phoneNumberId: string, status: WhatsAppAccountStatus = "connected"): void {
    this.n += 1;
    this.rows.push({
      id: `a0000000-0000-4000-8000-${String(this.n).padStart(12, "0")}`,
      shop_id: shopId,
      status,
      external_account_id: phoneNumberId,
      capabilities: {},
      last_error: null,
    });
  }

  list(_q: Queryable, shopId: string): Promise<WhatsAppAccountRow[]> {
    return Promise.resolve(
      this.rows
        .filter((r) => r.shop_id === shopId)
        .map(({ shop_id: _s, ...rest }) => ({ ...rest })),
    );
  }

  upsertPending(
    _q: Queryable,
    shopId: string,
    phoneNumberId: string,
    caps: WhatsAppCapabilities,
  ): Promise<string> {
    const taken = this.rows.some(
      (r) =>
        r.shop_id !== shopId &&
        r.external_account_id === phoneNumberId &&
        ["pending", "connected", "error"].includes(r.status),
    );
    if (taken) return Promise.reject(new NumberTakenError());
    const same = this.rows.find(
      (r) => r.shop_id === shopId && r.external_account_id === phoneNumberId,
    );
    if (same) {
      same.status = "pending";
      same.capabilities = { ...caps };
      same.last_error = null;
      return Promise.resolve(same.id);
    }
    this.seed(shopId, phoneNumberId, "pending");
    const row = this.rows[this.rows.length - 1] as Row;
    row.capabilities = { ...caps };
    return Promise.resolve(row.id);
  }

  setStatus(
    _q: Queryable,
    shopId: string,
    accountId: string,
    status: "connected" | "error",
    lastError: string | null,
  ): Promise<void> {
    const row = this.rows.find((r) => r.shop_id === shopId && r.id === accountId);
    if (row) {
      row.status = status;
      row.last_error = lastError;
    }
    return Promise.resolve();
  }
}

export class FakeGraph implements GraphClient {
  readonly calls: string[] = [];
  token = "tok-SECRET-business-token";
  phones: GraphPhone[] = [
    { id: "5550001", display_phone_number: "+92 300 1234567", verified_name: "Alpha Store" },
  ];
  failExchange: Error | null = null;
  failPhones: Error | null = null;
  failSubscribe: Error | null = null;
  failSend: Error | null = null;
  readonly sent: { token: string; phoneNumberId: string; to: string; text: string }[] = [];

  exchangeCode(code: string): Promise<string> {
    this.calls.push(`exchange:${code}`);
    return this.failExchange ? Promise.reject(this.failExchange) : Promise.resolve(this.token);
  }
  phoneNumbers(token: string, wabaId: string): Promise<GraphPhone[]> {
    this.calls.push(`phones:${token}:${wabaId}`);
    return this.failPhones ? Promise.reject(this.failPhones) : Promise.resolve(this.phones);
  }
  failCreateTemplate: Error | null = null;
  failListTemplates: Error | null = null;
  created: { token: string; wabaId: string; template: NewGraphTemplate }[] = [];
  remoteTemplates: GraphTemplate[] = [];
  sentTemplates: {
    token: string;
    phoneNumberId: string;
    to: string;
    name: string;
    language: string;
    params: string[];
  }[] = [];
  createTemplate(
    token: string,
    wabaId: string,
    template: NewGraphTemplate,
  ): Promise<{ id: string; status: string }> {
    this.calls.push(`create_template:${template.name}`);
    if (this.failCreateTemplate) return Promise.reject(this.failCreateTemplate);
    this.created.push({ token, wabaId, template });
    return Promise.resolve({ id: `tpl-${this.created.length}`, status: "PENDING" });
  }
  listTemplates(token: string, wabaId: string): Promise<GraphTemplate[]> {
    this.calls.push(`list_templates:${token}:${wabaId}`);
    return this.failListTemplates
      ? Promise.reject(this.failListTemplates)
      : Promise.resolve(this.remoteTemplates);
  }
  sendTemplate(
    token: string,
    phoneNumberId: string,
    to: string,
    t: { name: string; language: string; params: string[] },
  ): Promise<string> {
    this.calls.push(`send_template:${phoneNumberId}:${to}`);
    if (this.failSend) return Promise.reject(this.failSend);
    this.sentTemplates.push({ token, phoneNumberId, to, ...t });
    return Promise.resolve(`wamid.TPL${this.sentTemplates.length}`);
  }
  sendText(token: string, phoneNumberId: string, to: string, text: string): Promise<string> {
    this.calls.push(`send:${phoneNumberId}:${to}`);
    if (this.failSend) return Promise.reject(this.failSend);
    this.sent.push({ token, phoneNumberId, to, text });
    return Promise.resolve(`wamid.OUT${this.sent.length}`);
  }
  subscribeApp(token: string, wabaId: string): Promise<void> {
    this.calls.push(`subscribe:${token}:${wabaId}`);
    return this.failSubscribe ? Promise.reject(this.failSubscribe) : Promise.resolve();
  }
}

export class FakeCredentials implements CredentialStore {
  readonly puts: { shopId: string; accountId: string; secret: string; actor: CredentialActor }[] =
    [];
  put(shopId: string, accountId: string, secret: string, actor: CredentialActor): Promise<boolean> {
    this.puts.push({ shopId, accountId, secret, actor });
    return Promise.resolve(true);
  }
  get(): Promise<string | null> {
    return Promise.resolve(null);
  }
  revoke(): Promise<boolean> {
    return Promise.resolve(false);
  }
}
