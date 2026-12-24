import type { Queryable } from "../db/pool.js";
import {
  DuplicateConversationError,
  DuplicateIdentityError,
  DuplicateMessageError,
} from "../modules/conversations/repo.js";
import type {
  ConversationFilter,
  ConversationPatch,
  ConversationRow,
  ConversationsRepo,
  IdentityInfo,
  MessageRow,
  NewMedia,
  NewMessage,
} from "../modules/conversations/repo.js";
import { AddressLimitError, DuplicatePhoneError } from "../modules/customers/repo.js";
import type {
  AddressPatch,
  AddressRow,
  CustomerPatch,
  CustomerRow,
  CustomersRepo,
  IdentityRow,
  NewAddress,
  NewCustomer,
} from "../modules/customers/repo.js";
import type { FakePrivacyEnv } from "./fake-privacy.js";

interface FCustomer extends CustomerRow {
  shop_id: string;
}
interface FAddress extends AddressRow {
  shop_id: string;
  customer_id: string;
}
interface FIdentity {
  shop_id: string;
  id: string;
  customer_id: string;
  channel_key: string;
  external_id: string;
  handle: string | null;
  created_at: string;
}
interface FConversation {
  shop_id: string;
  id: string;
  customer_id: string;
  channel_identity_id: string;
  channel_key: string;
  integration_account_id: string | null;
  status: ConversationRow["status"];
  ai_mode: ConversationRow["ai_mode"];
  assigned_membership_id: string | null;
  unread_count: number;
  language_code: string | null;
  last_message_at: string | null;
  last_inbound_at: string | null;
  closed_at: string | null;
  created_at: string;
}
interface FMedia extends NewMedia {
  shop_id: string;
  id: string;
  file_state: "stored" | "pending_delete";
  delete_requested_at: string | null;
  created_at: string;
}
interface FMessage extends MessageRow {
  shop_id: string;
  external_message_id: string | null;
  client_key: string | null;
  media_id: string | null;
  sender_membership_id: string | null;
}
interface FMembership {
  shop_id: string;
  id: string;
  user_id: string;
  can_read: boolean;
}
interface FWebhookEvent {
  shop_id: string | null;
  id: string;
  customer_id: string | null;
}

export interface ChatStore {
  customers: FCustomer[];
  addresses: FAddress[];
  identities: FIdentity[];
  conversations: FConversation[];
  messages: FMessage[];
  media: FMedia[];
  memberships: FMembership[];
  webhookEvents: FWebhookEvent[];
  counter: number;
}

/**
 * In-memory stand-in for the six tables of migration 17, used only in tests. It keeps the rules the code relies on: shop scoping,
 * the unique phone, the unique identity and thread, the unique external message id and client key, at most 10 addresses, one default
 * address, no change to an anonymized customer, and the TRIGGER on messages (inbox order, unread count, re-opening). State lives in
 * the privacy environment so a failed transaction rolls it back. It does NOT test SQL.
 */
export class FakeChat {
  constructor(private readonly env: FakePrivacyEnv) {}

  get store(): ChatStore {
    return (this.env.state["chat"] ??= {
      customers: [],
      addresses: [],
      identities: [],
      conversations: [],
      messages: [],
      media: [],
      memberships: [],
      webhookEvents: [],
      counter: 0,
    }) as ChatStore;
  }

  private id(): string {
    this.store.counter += 1;
    return `10000000-0000-4000-8000-${String(this.store.counter).padStart(12, "0")}`;
  }
  private now(): string {
    this.store.counter += 1;
    return new Date(Date.UTC(2026, 10, 13, 10, 0, 0) + this.store.counter * 1000).toISOString();
  }

  /** The customers repo over this store. */
  get customersRepo(): CustomersRepo {
    return {
      list: (_q, shopId, f) => this.listCustomers(shopId, f),
      get: (_q, shopId, id) => this.getCustomer(shopId, id),
      findByPhone: (q, shopId, phone) => this.findByPhone(q, shopId, phone),
      insert: (q, shopId, c) => this.insert(q, shopId, c),
      update: (_q, shopId, id, p) => this.updateCustomer(shopId, id, p),
      addresses: (q, shopId, c) => this.addresses(q, shopId, c),
      countAddresses: (q, shopId, c) => this.countAddresses(q, shopId, c),
      insertAddress: (q, shopId, c, a) => this.insertAddress(q, shopId, c, a),
      updateAddress: (q, shopId, c, id, p) => this.updateAddress(q, shopId, c, id, p),
      deleteAddress: (q, shopId, c, id) => this.deleteAddress(q, shopId, c, id),
      clearDefault: (q, shopId, c, e) => this.clearDefault(q, shopId, c, e),
      identities: (q, shopId, c) => this.identities(q, shopId, c),
      conversationIds: (q, shopId, c) => this.conversationIds(q, shopId, c),
    };
  }

  /** The conversations repo over the same store. */
  get conversationsRepo(): ConversationsRepo {
    return {
      list: (_q, shopId, f) => this.listConversations(shopId, f),
      get: (_q, shopId, id) => this.getConversation(shopId, id),
      lock: (q, shopId, id) => this.lock(q, shopId, id),
      update: (_q, shopId, id, p) => this.updateConversation(shopId, id, p),
      listMessages: (q, shopId, c, b, l) => this.listMessages(q, shopId, c, b, l),
      findMessageByClientKey: (q, shopId, c, k) => this.findMessageByClientKey(q, shopId, c, k),
      insertMessage: (q, shopId, m) => this.insertMessage(q, shopId, m),
      insertMedia: (q, shopId, m) => this.insertMedia(q, shopId, m),
      membershipOf: (q, shopId, u) => this.membershipOf(q, shopId, u),
      canHandle: (q, shopId, m) => this.canHandle(q, shopId, m),
      findIdentity: (q, shopId, c, e) => this.findIdentity(q, shopId, c, e),
      insertIdentity: (q, shopId, c, ch, e, h) => this.insertIdentity(q, shopId, c, ch, e, h),
      updateIdentityHandle: (q, shopId, i, h) => this.updateIdentityHandle(q, shopId, i, h),
      findConversationIdByIdentity: (q, shopId, i) =>
        this.findConversationIdByIdentity(q, shopId, i),
      insertConversation: (q, shopId, c) => this.insertConversation(q, shopId, c),
      findMessageByExternalId: (q, shopId, c, e) => this.findMessageByExternalId(q, shopId, c, e),
      linkWebhookEvent: (q, e, c) => this.linkWebhookEvent(q, e, c),
    };
  }

  // ------------------------------------------------------------ seeds

  seedCustomer(
    shopId: string,
    id: string,
    o: Partial<Pick<CustomerRow, "display_name" | "phone_e164" | "email" | "source">> = {},
  ): CustomerRow {
    const at = this.now();
    const row: FCustomer = {
      shop_id: shopId,
      id,
      display_name: o.display_name ?? null,
      phone_e164: o.phone_e164 ?? null,
      email: o.email ?? null,
      language_code: null,
      source: o.source ?? "merchant",
      anonymized_at: null,
      created_at: at,
      updated_at: at,
    };
    this.store.customers.push(row);
    this.env.addCustomer(shopId, id);
    return row;
  }
  seedConversation(
    shopId: string,
    id: string,
    customerId: string,
    o: {
      channel_key?: string;
      identityId?: string;
      status?: ConversationRow["status"];
      externalId?: string;
      integrationAccountId?: string;
    } = {},
  ): void {
    const identityId = o.identityId ?? this.id();
    if (!this.store.identities.some((i) => i.id === identityId && i.shop_id === shopId)) {
      this.store.identities.push({
        shop_id: shopId,
        id: identityId,
        customer_id: customerId,
        channel_key: o.channel_key ?? "whatsapp",
        external_id: o.externalId ?? `ext-${identityId}`,
        handle: null,
        created_at: this.now(),
      });
    }
    this.store.conversations.push({
      shop_id: shopId,
      id,
      customer_id: customerId,
      channel_identity_id: identityId,
      channel_key: o.channel_key ?? "whatsapp",
      integration_account_id: o.integrationAccountId ?? null,
      status: o.status ?? "open",
      ai_mode: "on",
      assigned_membership_id: null,
      unread_count: 0,
      language_code: null,
      last_message_at: null,
      last_inbound_at: null,
      closed_at: o.status === "closed" ? this.now() : null,
      created_at: this.now(),
    });
  }
  seedMembership(
    shopId: string,
    userId: string,
    o: { id?: string; can_read?: boolean } = {},
  ): string {
    const id = o.id ?? this.id();
    this.store.memberships.push({
      shop_id: shopId,
      id,
      user_id: userId,
      can_read: o.can_read ?? true,
    });
    return id;
  }
  seedWebhookEvent(shopId: string | null, id: string): void {
    this.store.webhookEvents.push({ shop_id: shopId, id, customer_id: null });
  }
  /** A message straight into the store, with the trigger. */
  seedMessage(shopId: string, conversationId: string, o: Partial<NewMessage> = {}): MessageRow {
    return this.addMessage(shopId, {
      conversationId,
      direction: "in",
      senderType: "customer",
      senderMembershipId: null,
      externalMessageId: null,
      clientKey: null,
      contentType: "text",
      text: "hello",
      mediaId: null,
      languageCode: null,
      deliveryStatus: "received",
      throttled: false,
      ...o,
    });
  }

  // ------------------------------------------------------------ customers

  listCustomers(
    shopId: string,
    f: { search?: string; limit: number; offset: number },
  ): Promise<{ rows: CustomerRow[]; total: number }> {
    const s = f.search?.toLowerCase();
    const all = this.store.customers
      .filter(
        (c) =>
          c.shop_id === shopId &&
          (!s || [c.display_name, c.email, c.phone_e164].some((v) => v?.toLowerCase().includes(s))),
      )
      .sort((a, b) =>
        a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : a.id < b.id ? -1 : 1,
      );
    return Promise.resolve({
      total: all.length,
      rows: all.slice(f.offset, f.offset + f.limit).map(strip),
    });
  }

  findByPhone(_q: Queryable, shopId: string, phone: string): Promise<CustomerRow | null> {
    const c = this.store.customers.find((x) => x.shop_id === shopId && x.phone_e164 === phone);
    return Promise.resolve(c ? strip(c) : null);
  }

  insert(_q: Queryable, shopId: string, c: NewCustomer): Promise<CustomerRow> {
    if (
      c.phone !== null &&
      this.store.customers.some((x) => x.shop_id === shopId && x.phone_e164 === c.phone)
    )
      return Promise.reject(new DuplicatePhoneError());
    const at = this.now();
    const row: FCustomer = {
      shop_id: shopId,
      id: this.id(),
      display_name: c.displayName,
      phone_e164: c.phone,
      email: c.email,
      language_code: c.languageCode,
      source: c.source,
      anonymized_at: null,
      created_at: at,
      updated_at: at,
    };
    this.store.customers.push(row);
    this.env.addCustomer(shopId, row.id);
    return Promise.resolve(strip(row));
  }

  updateCustomer(shopId: string, id: string, p: CustomerPatch): Promise<CustomerRow | null> {
    const c = this.store.customers.find((x) => x.shop_id === shopId && x.id === id);
    if (!c) return Promise.resolve(null);
    if (c.anonymized_at !== null) return Promise.resolve(null);
    if (
      p.phone &&
      this.store.customers.some(
        (x) => x.shop_id === shopId && x.id !== id && x.phone_e164 === p.phone,
      )
    )
      return Promise.reject(new DuplicatePhoneError());
    if (p.displayName !== undefined) c.display_name = p.displayName;
    if (p.phone !== undefined) c.phone_e164 = p.phone;
    if (p.email !== undefined) c.email = p.email;
    if (p.languageCode !== undefined) c.language_code = p.languageCode;
    c.updated_at = this.now();
    return Promise.resolve(strip(c));
  }

  addresses(_q: Queryable, shopId: string, customerId: string): Promise<AddressRow[]> {
    return Promise.resolve(
      this.store.addresses
        .filter((a) => a.shop_id === shopId && a.customer_id === customerId)
        .sort(
          (a, b) =>
            Number(b.is_default) - Number(a.is_default) || (a.created_at < b.created_at ? -1 : 1),
        )
        .map(stripAddress),
    );
  }
  countAddresses(_q: Queryable, shopId: string, customerId: string): Promise<number> {
    return Promise.resolve(
      this.store.addresses.filter((a) => a.shop_id === shopId && a.customer_id === customerId)
        .length,
    );
  }
  insertAddress(
    _q: Queryable,
    shopId: string,
    customerId: string,
    a: NewAddress,
  ): Promise<AddressRow> {
    const mine = this.store.addresses.filter(
      (x) => x.shop_id === shopId && x.customer_id === customerId,
    );
    if (mine.length >= 10) return Promise.reject(new AddressLimitError());
    if (a.isDefault && mine.some((x) => x.is_default))
      return Promise.reject(new Error("unique violation: one default address"));
    const row: FAddress = {
      shop_id: shopId,
      customer_id: customerId,
      id: this.id(),
      label: a.label,
      country_code: a.countryCode,
      city: a.city,
      line1: a.line1,
      line2: a.line2,
      postal_code: a.postalCode,
      is_default: a.isDefault,
      validated_at: null,
      created_at: this.now(),
    };
    this.store.addresses.push(row);
    return Promise.resolve(stripAddress(row));
  }
  updateAddress(
    _q: Queryable,
    shopId: string,
    customerId: string,
    id: string,
    p: AddressPatch,
  ): Promise<AddressRow | null> {
    const a = this.store.addresses.find(
      (x) => x.shop_id === shopId && x.customer_id === customerId && x.id === id,
    );
    if (!a) return Promise.resolve(null);
    if (
      p.isDefault === true &&
      this.store.addresses.some(
        (x) => x.shop_id === shopId && x.customer_id === customerId && x.id !== id && x.is_default,
      )
    )
      return Promise.reject(new Error("unique violation: one default address"));
    if (p.label !== undefined) a.label = p.label;
    if (p.countryCode !== undefined) a.country_code = p.countryCode;
    if (p.city !== undefined) a.city = p.city;
    if (p.line1 !== undefined) a.line1 = p.line1;
    if (p.line2 !== undefined) a.line2 = p.line2;
    if (p.postalCode !== undefined) a.postal_code = p.postalCode;
    if (p.isDefault !== undefined) a.is_default = p.isDefault;
    return Promise.resolve(stripAddress(a));
  }
  deleteAddress(_q: Queryable, shopId: string, customerId: string, id: string): Promise<boolean> {
    const n = this.store.addresses.length;
    this.store.addresses = this.store.addresses.filter(
      (x) => !(x.shop_id === shopId && x.customer_id === customerId && x.id === id),
    );
    return Promise.resolve(this.store.addresses.length < n);
  }
  clearDefault(
    _q: Queryable,
    shopId: string,
    customerId: string,
    exceptId: string | null,
  ): Promise<void> {
    for (const a of this.store.addresses)
      if (a.shop_id === shopId && a.customer_id === customerId && a.id !== exceptId)
        a.is_default = false;
    return Promise.resolve();
  }
  identities(_q: Queryable, shopId: string, customerId: string): Promise<IdentityRow[]> {
    return Promise.resolve(
      this.store.identities
        .filter((i) => i.shop_id === shopId && i.customer_id === customerId)
        .map((i) => ({ id: i.id, channel_key: i.channel_key, handle: i.handle })),
    );
  }
  conversationIds(_q: Queryable, shopId: string, customerId: string): Promise<string[]> {
    return Promise.resolve(
      this.store.conversations
        .filter((c) => c.shop_id === shopId && c.customer_id === customerId)
        .map((c) => c.id),
    );
  }
  getCustomer(shopId: string, id: string): Promise<CustomerRow | null> {
    const c = this.store.customers.find((x) => x.shop_id === shopId && x.id === id);
    return Promise.resolve(c ? strip(c) : null);
  }

  // ------------------------------------------------------------ conversations

  getConversation(shopId: string, id: string): Promise<ConversationRow | null> {
    return Promise.resolve(this.conversationRow(shopId, id));
  }

  private conversationRow(shopId: string, id: string): ConversationRow | null {
    const c = this.store.conversations.find((x) => x.shop_id === shopId && x.id === id);
    if (!c) return null;
    const cu = this.store.customers.find((x) => x.shop_id === shopId && x.id === c.customer_id);
    const last = this.store.messages
      .filter((m) => m.shop_id === shopId && m.conversation_id === id)
      .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0];
    return {
      id: c.id,
      customer_id: c.customer_id,
      customer_name: cu?.display_name ?? null,
      customer_phone: cu?.phone_e164 ?? null,
      channel_key: c.channel_key,
      integration_account_id: c.integration_account_id,
      status: c.status,
      ai_mode: c.ai_mode,
      assigned_membership_id: c.assigned_membership_id,
      unread_count: c.unread_count,
      language_code: c.language_code,
      last_message_at: c.last_message_at,
      last_inbound_at: c.last_inbound_at,
      created_at: c.created_at,
      last_message: last
        ? {
            direction: last.direction,
            sender_type: last.sender_type,
            content_type: last.content_type,
            preview: last.text === null ? null : last.text.slice(0, 120),
            created_at: last.created_at,
          }
        : null,
    };
  }

  listConversations(
    shopId: string,
    f: ConversationFilter,
  ): Promise<{ rows: ConversationRow[]; total: number }> {
    const s = f.search?.toLowerCase();
    const rows = this.store.conversations
      .filter((c) => c.shop_id === shopId)
      .map((c) => this.conversationRow(shopId, c.id) as ConversationRow)
      .filter(
        (r) =>
          (!f.status || r.status === f.status) &&
          (!f.assignedMembershipId || r.assigned_membership_id === f.assignedMembershipId) &&
          (f.unassigned !== true || r.assigned_membership_id === null) &&
          (f.unread !== true || r.unread_count > 0) &&
          (!s || [r.customer_name, r.customer_phone].some((v) => v?.toLowerCase().includes(s))),
      )
      .sort(
        (a, b) =>
          (b.last_message_at ?? "").localeCompare(a.last_message_at ?? "") ||
          (a.id < b.id ? -1 : 1),
      );
    return Promise.resolve({ total: rows.length, rows: rows.slice(f.offset, f.offset + f.limit) });
  }

  lock(_q: Queryable, shopId: string, id: string): Promise<boolean> {
    return Promise.resolve(
      this.store.conversations.some((c) => c.shop_id === shopId && c.id === id),
    );
  }

  updateConversation(shopId: string, id: string, p: ConversationPatch): Promise<void> {
    const c = this.store.conversations.find((x) => x.shop_id === shopId && x.id === id);
    if (!c) return Promise.resolve();
    if (p.status !== undefined) {
      c.status = p.status;
      c.closed_at = p.status === "closed" ? (c.closed_at ?? this.now()) : null;
    }
    if (p.aiMode !== undefined) c.ai_mode = p.aiMode;
    if (p.assignedMembershipId !== undefined) c.assigned_membership_id = p.assignedMembershipId;
    if (p.unreadCount !== undefined) c.unread_count = p.unreadCount;
    if (p.integrationAccountId !== undefined) c.integration_account_id = p.integrationAccountId;
    if (p.languageCode !== undefined) c.language_code = p.languageCode;
    return Promise.resolve();
  }

  listMessages(
    _q: Queryable,
    shopId: string,
    conversationId: string,
    beforeId: string | null,
    limit: number,
  ): Promise<MessageRow[] | "bad_cursor"> {
    const all = this.store.messages
      .filter((m) => m.shop_id === shopId && m.conversation_id === conversationId)
      .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
    let from = all;
    if (beforeId !== null) {
      const at = all.findIndex((m) => m.id === beforeId);
      if (at < 0) return Promise.resolve("bad_cursor");
      from = all.slice(at + 1);
    }
    return Promise.resolve(from.slice(0, limit + 1).map(stripMessage));
  }
  findMessageByClientKey(
    _q: Queryable,
    shopId: string,
    conversationId: string,
    key: string,
  ): Promise<MessageRow | null> {
    const m = this.store.messages.find(
      (x) => x.shop_id === shopId && x.conversation_id === conversationId && x.client_key === key,
    );
    return Promise.resolve(m ? stripMessage(m) : null);
  }
  insertMessage(_q: Queryable, shopId: string, m: NewMessage): Promise<MessageRow> {
    try {
      return Promise.resolve(this.addMessage(shopId, m));
    } catch (err) {
      return Promise.reject(err);
    }
  }

  private addMessage(shopId: string, m: NewMessage): MessageRow {
    const conv = this.store.conversations.find(
      (c) => c.shop_id === shopId && c.id === m.conversationId,
    );
    if (!conv) throw new Error("foreign key: conversation");
    if (
      m.externalMessageId !== null &&
      this.store.messages.some(
        (x) =>
          x.shop_id === shopId &&
          x.conversation_id === m.conversationId &&
          x.external_message_id === m.externalMessageId,
      )
    )
      throw new DuplicateMessageError("external");
    if (
      m.clientKey !== null &&
      this.store.messages.some(
        (x) =>
          x.shop_id === shopId &&
          x.conversation_id === m.conversationId &&
          x.client_key === m.clientKey,
      )
    )
      throw new DuplicateMessageError("client");
    if (m.text === null && m.mediaId === null)
      throw new Error("check: a message needs text or media");
    const media = m.mediaId
      ? this.store.media.find((x) => x.shop_id === shopId && x.id === m.mediaId)
      : undefined;
    const row: FMessage = {
      shop_id: shopId,
      id: this.id(),
      conversation_id: m.conversationId,
      direction: m.direction,
      sender_type: m.senderType,
      content_type: m.contentType,
      text: m.text,
      media: media
        ? {
            id: media.id,
            kind: media.kind,
            mime: media.mime,
            size_bytes: media.sizeBytes,
            transcript: media.transcript,
            analysis: null,
          }
        : null,
      delivery_status: m.deliveryStatus,
      failed_reason: null,
      throttled: m.throttled,
      created_at: this.now(),
      external_message_id: m.externalMessageId,
      client_key: m.clientKey,
      media_id: m.mediaId,
      sender_membership_id: m.senderMembershipId,
    };
    this.store.messages.push(row);
    // The trigger of migration 17.
    conv.last_message_at = row.created_at;
    if (m.direction === "in") {
      conv.last_inbound_at = row.created_at;
      conv.unread_count += 1;
      if (conv.status === "closed") {
        conv.status = "open";
        conv.closed_at = null;
      }
    }
    return stripMessage(row);
  }

  insertMedia(_q: Queryable, shopId: string, m: NewMedia): Promise<string> {
    const row: FMedia = {
      ...m,
      shop_id: shopId,
      id: this.id(),
      file_state: "stored",
      delete_requested_at: null,
      created_at: this.now(),
    };
    this.store.media.push(row);
    return Promise.resolve(row.id);
  }

  membershipOf(_q: Queryable, shopId: string, userId: string): Promise<{ id: string } | null> {
    const m = this.store.memberships.find((x) => x.shop_id === shopId && x.user_id === userId);
    return Promise.resolve(m ? { id: m.id } : null);
  }
  canHandle(_q: Queryable, shopId: string, membershipId: string): Promise<boolean> {
    return Promise.resolve(
      this.store.memberships.some(
        (x) => x.shop_id === shopId && x.id === membershipId && x.can_read,
      ),
    );
  }

  findIdentity(
    _q: Queryable,
    shopId: string,
    channelKey: string,
    externalId: string,
  ): Promise<IdentityInfo | null> {
    const i = this.store.identities.find(
      (x) => x.shop_id === shopId && x.channel_key === channelKey && x.external_id === externalId,
    );
    return Promise.resolve(i ? { id: i.id, customer_id: i.customer_id } : null);
  }
  insertIdentity(
    _q: Queryable,
    shopId: string,
    customerId: string,
    channelKey: string,
    externalId: string,
    handle: string | null,
  ): Promise<IdentityInfo> {
    if (
      this.store.identities.some(
        (x) => x.shop_id === shopId && x.channel_key === channelKey && x.external_id === externalId,
      )
    )
      return Promise.reject(new DuplicateIdentityError());
    const row: FIdentity = {
      shop_id: shopId,
      id: this.id(),
      customer_id: customerId,
      channel_key: channelKey,
      external_id: externalId,
      handle,
      created_at: this.now(),
    };
    this.store.identities.push(row);
    return Promise.resolve({ id: row.id, customer_id: customerId });
  }
  updateIdentityHandle(
    _q: Queryable,
    shopId: string,
    identityId: string,
    handle: string,
  ): Promise<void> {
    const i = this.store.identities.find((x) => x.shop_id === shopId && x.id === identityId);
    if (i) i.handle = handle;
    return Promise.resolve();
  }
  findConversationIdByIdentity(
    _q: Queryable,
    shopId: string,
    identityId: string,
  ): Promise<string | null> {
    return Promise.resolve(
      this.store.conversations.find(
        (c) => c.shop_id === shopId && c.channel_identity_id === identityId,
      )?.id ?? null,
    );
  }
  insertConversation(
    _q: Queryable,
    shopId: string,
    c: {
      customerId: string;
      identityId: string;
      channelKey: string;
      integrationAccountId: string | null;
      languageCode: string | null;
    },
  ): Promise<string> {
    if (
      this.store.conversations.some(
        (x) => x.shop_id === shopId && x.channel_identity_id === c.identityId,
      )
    )
      return Promise.reject(new DuplicateConversationError());
    const id = this.id();
    this.store.conversations.push({
      shop_id: shopId,
      id,
      customer_id: c.customerId,
      channel_identity_id: c.identityId,
      channel_key: c.channelKey,
      integration_account_id: c.integrationAccountId,
      status: "open",
      ai_mode: "on",
      assigned_membership_id: null,
      unread_count: 0,
      language_code: c.languageCode,
      last_message_at: null,
      last_inbound_at: null,
      closed_at: null,
      created_at: this.now(),
    });
    return Promise.resolve(id);
  }
  findMessageByExternalId(
    _q: Queryable,
    shopId: string,
    conversationId: string,
    externalId: string,
  ): Promise<{ id: string } | null> {
    const m = this.store.messages.find(
      (x) =>
        x.shop_id === shopId &&
        x.conversation_id === conversationId &&
        x.external_message_id === externalId,
    );
    return Promise.resolve(m ? { id: m.id } : null);
  }
  linkWebhookEvent(_q: Queryable, eventId: string, customerId: string): Promise<boolean> {
    const shopId = this.env.contexts[this.env.contexts.length - 1]?.shopId ?? null;
    const e = this.store.webhookEvents.find((x) => x.id === eventId);
    if (
      !e ||
      shopId === null ||
      e.shop_id !== shopId ||
      (e.customer_id !== null && e.customer_id !== customerId)
    )
      return Promise.resolve(false);
    if (!this.store.customers.some((c) => c.shop_id === shopId && c.id === customerId))
      return Promise.resolve(false);
    e.customer_id = customerId;
    return Promise.resolve(true);
  }
}

const strip = (c: FCustomer): CustomerRow => ({
  id: c.id,
  display_name: c.display_name,
  phone_e164: c.phone_e164,
  email: c.email,
  language_code: c.language_code,
  source: c.source,
  anonymized_at: c.anonymized_at,
  created_at: c.created_at,
  updated_at: c.updated_at,
});
const stripAddress = (a: FAddress): AddressRow => ({
  id: a.id,
  label: a.label,
  country_code: a.country_code,
  city: a.city,
  line1: a.line1,
  line2: a.line2,
  postal_code: a.postal_code,
  is_default: a.is_default,
  validated_at: a.validated_at,
  created_at: a.created_at,
});
const stripMessage = (m: FMessage): MessageRow => ({
  id: m.id,
  conversation_id: m.conversation_id,
  direction: m.direction,
  sender_type: m.sender_type,
  content_type: m.content_type,
  text: m.text,
  media: m.media,
  delivery_status: m.delivery_status,
  failed_reason: m.failed_reason,
  throttled: m.throttled,
  created_at: m.created_at,
});
