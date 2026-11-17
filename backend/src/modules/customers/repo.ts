import type { Queryable } from "../../db/pool.js";
import { likePattern } from "../catalog/repo.js";

/** The phone number is already used by another customer of this shop (unique index customers_phone_key). */
export class DuplicatePhoneError extends Error {
  constructor() {
    super("this phone number belongs to another customer");
    this.name = "DuplicatePhoneError";
  }
}

/** The customer already has 10 addresses (trigger of migration 17). */
export class AddressLimitError extends Error {
  constructor() {
    super("a customer can have at most 10 addresses");
    this.name = "AddressLimitError";
  }
}

export interface CustomerRow {
  id: string;
  display_name: string | null;
  phone_e164: string | null;
  email: string | null;
  language_code: string | null;
  source: "channel" | "merchant";
  anonymized_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface AddressRow {
  id: string;
  label: string | null;
  country_code: string;
  city: string;
  line1: string;
  line2: string | null;
  postal_code: string | null;
  is_default: boolean;
  validated_at: string | null;
  created_at: string;
}

export interface IdentityRow {
  id: string;
  channel_key: string;
  handle: string | null;
}

export interface NewCustomer {
  displayName: string | null;
  phone: string | null;
  email: string | null;
  languageCode: string | null;
  source: "channel" | "merchant";
  createdBy: string | null;
}

/** Each key present is changed (null clears it). A key left out stays as it is. */
export interface CustomerPatch {
  displayName?: string | null;
  phone?: string | null;
  email?: string | null;
  languageCode?: string | null;
}

export interface NewAddress {
  label: string | null;
  countryCode: string;
  city: string;
  line1: string;
  line2: string | null;
  postalCode: string | null;
  isDefault: boolean;
}

export interface AddressPatch {
  label?: string | null;
  countryCode?: string;
  city?: string;
  line1?: string;
  line2?: string | null;
  postalCode?: string | null;
  isDefault?: boolean;
}

/**
 * Storage for the customers of ONE shop. Every function runs on the Queryable of an open shop (or job) transaction with row
 * level security on; the shop id is still a parameter and part of every WHERE (defence in depth, docs/01 section 13).
 */
export interface CustomersRepo {
  list(
    q: Queryable,
    shopId: string,
    f: { search?: string; limit: number; offset: number },
  ): Promise<{ rows: CustomerRow[]; total: number }>;
  get(q: Queryable, shopId: string, id: string): Promise<CustomerRow | null>;
  findByPhone(q: Queryable, shopId: string, phone: string): Promise<CustomerRow | null>;
  /** Throws DuplicatePhoneError. */
  insert(q: Queryable, shopId: string, c: NewCustomer): Promise<CustomerRow>;
  /** Throws DuplicatePhoneError. Returns null when the customer does not exist in this shop. */
  update(
    q: Queryable,
    shopId: string,
    id: string,
    patch: CustomerPatch,
  ): Promise<CustomerRow | null>;

  addresses(q: Queryable, shopId: string, customerId: string): Promise<AddressRow[]>;
  countAddresses(q: Queryable, shopId: string, customerId: string): Promise<number>;
  /** Throws AddressLimitError. */
  insertAddress(
    q: Queryable,
    shopId: string,
    customerId: string,
    a: NewAddress,
  ): Promise<AddressRow>;
  updateAddress(
    q: Queryable,
    shopId: string,
    customerId: string,
    id: string,
    patch: AddressPatch,
  ): Promise<AddressRow | null>;
  deleteAddress(q: Queryable, shopId: string, customerId: string, id: string): Promise<boolean>;
  /** Turns the default flag off on every address of the customer except `exceptId`. */
  clearDefault(
    q: Queryable,
    shopId: string,
    customerId: string,
    exceptId: string | null,
  ): Promise<void>;

  identities(q: Queryable, shopId: string, customerId: string): Promise<IdentityRow[]>;
  conversationIds(q: Queryable, shopId: string, customerId: string): Promise<string[]>;
}

// ---------------------------------------------------------------- Postgres

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const isoOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : iso(v));

function pgCode(err: unknown): { code?: string; constraint?: string; message?: string } {
  return typeof err === "object" && err !== null
    ? (err as { code?: string; constraint?: string; message?: string })
    : {};
}

interface CustomerDb {
  id: string;
  display_name: string | null;
  phone_e164: string | null;
  email: string | null;
  language_code: string | null;
  source: "channel" | "merchant";
  anonymized_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}
const CUSTOMER_COLS =
  "id, display_name, phone_e164, email, language_code, source, anonymized_at, created_at, updated_at";
export const toCustomer = (r: CustomerDb): CustomerRow => ({
  id: r.id,
  display_name: r.display_name,
  phone_e164: r.phone_e164,
  email: r.email,
  language_code: r.language_code,
  source: r.source,
  anonymized_at: isoOrNull(r.anonymized_at),
  created_at: iso(r.created_at),
  updated_at: iso(r.updated_at),
});

interface AddressDb {
  id: string;
  label: string | null;
  country_code: string;
  city: string;
  line1: string;
  line2: string | null;
  postal_code: string | null;
  is_default: boolean;
  validated_at: Date | string | null;
  created_at: Date | string;
}
const ADDRESS_COLS =
  "id, label, country_code, city, line1, line2, postal_code, is_default, validated_at, created_at";
const toAddress = (r: AddressDb): AddressRow => ({
  id: r.id,
  label: r.label,
  country_code: r.country_code,
  city: r.city,
  line1: r.line1,
  line2: r.line2,
  postal_code: r.postal_code,
  is_default: r.is_default,
  validated_at: isoOrNull(r.validated_at),
  created_at: iso(r.created_at),
});

/** Builds `col = $n, ...` for the keys present in a patch. */
function setClause(cols: [string, unknown][], startAt: number): { sql: string; values: unknown[] } {
  const present = cols.filter(([, v]) => v !== undefined);
  return {
    sql: present.map(([c], i) => `${c} = $${startAt + i}`).join(", "),
    values: present.map(([, v]) => v),
  };
}

export const pgCustomersRepo: CustomersRepo = {
  async list(q, shopId, f) {
    const values: unknown[] = [shopId];
    let where = "shop_id = $1";
    if (f.search) {
      values.push(likePattern(f.search));
      const n = values.length;
      where += ` and (display_name ilike $${n} escape '\\' or email ilike $${n} escape '\\' or phone_e164 ilike $${n} escape '\\')`;
    }
    const total = await q.query<{ n: string }>(
      `select count(*) as n from public.customers where ${where}`,
      values,
    );
    values.push(f.limit, f.offset);
    const { rows } = await q.query<CustomerDb>(
      `select ${CUSTOMER_COLS} from public.customers where ${where} order by created_at desc, id limit $${values.length - 1} offset $${values.length}`,
      values,
    );
    return { total: Number(total.rows[0]?.n ?? 0), rows: rows.map(toCustomer) };
  },

  async get(q, shopId, id) {
    const { rows } = await q.query<CustomerDb>(
      `select ${CUSTOMER_COLS} from public.customers where shop_id = $1 and id = $2`,
      [shopId, id],
    );
    return rows[0] ? toCustomer(rows[0]) : null;
  },

  async findByPhone(q, shopId, phone) {
    const { rows } = await q.query<CustomerDb>(
      `select ${CUSTOMER_COLS} from public.customers where shop_id = $1 and phone_e164 = $2`,
      [shopId, phone],
    );
    return rows[0] ? toCustomer(rows[0]) : null;
  },

  async insert(q, shopId, c) {
    try {
      const { rows } = await q.query<CustomerDb>(
        `insert into public.customers (shop_id, display_name, phone_e164, email, language_code, source, created_by)
         values ($1, $2, $3, $4, $5, $6, $7) returning ${CUSTOMER_COLS}`,
        [shopId, c.displayName, c.phone, c.email, c.languageCode, c.source, c.createdBy],
      );
      return toCustomer(rows[0] as CustomerDb);
    } catch (err) {
      if (pgCode(err).code === "23505" && pgCode(err).constraint === "customers_phone_key")
        throw new DuplicatePhoneError();
      throw err;
    }
  },

  async update(q, shopId, id, patch) {
    const set = setClause(
      [
        ["display_name", patch.displayName],
        ["phone_e164", patch.phone],
        ["email", patch.email],
        ["language_code", patch.languageCode],
      ],
      3,
    );
    if (set.sql === "") return pgCustomersRepo.get(q, shopId, id);
    try {
      const { rows } = await q.query<CustomerDb>(
        `update public.customers set ${set.sql} where shop_id = $1 and id = $2 and anonymized_at is null returning ${CUSTOMER_COLS}`,
        [shopId, id, ...set.values],
      );
      return rows[0] ? toCustomer(rows[0]) : null;
    } catch (err) {
      if (pgCode(err).code === "23505" && pgCode(err).constraint === "customers_phone_key")
        throw new DuplicatePhoneError();
      throw err;
    }
  },

  async addresses(q, shopId, customerId) {
    const { rows } = await q.query<AddressDb>(
      `select ${ADDRESS_COLS} from public.customer_addresses where shop_id = $1 and customer_id = $2 order by is_default desc, created_at, id`,
      [shopId, customerId],
    );
    return rows.map(toAddress);
  },

  async countAddresses(q, shopId, customerId) {
    const { rows } = await q.query<{ n: string }>(
      "select count(*) as n from public.customer_addresses where shop_id = $1 and customer_id = $2",
      [shopId, customerId],
    );
    return Number(rows[0]?.n ?? 0);
  },

  async insertAddress(q, shopId, customerId, a) {
    try {
      const { rows } = await q.query<AddressDb>(
        `insert into public.customer_addresses (shop_id, customer_id, label, country_code, city, line1, line2, postal_code, is_default)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning ${ADDRESS_COLS}`,
        [
          shopId,
          customerId,
          a.label,
          a.countryCode,
          a.city,
          a.line1,
          a.line2,
          a.postalCode,
          a.isDefault,
        ],
      );
      return toAddress(rows[0] as AddressDb);
    } catch (err) {
      if (
        pgCode(err).code === "23514" &&
        (pgCode(err).message ?? "").includes("at most 10 addresses")
      )
        throw new AddressLimitError();
      throw err;
    }
  },

  async updateAddress(q, shopId, customerId, id, patch) {
    const set = setClause(
      [
        ["label", patch.label],
        ["country_code", patch.countryCode],
        ["city", patch.city],
        ["line1", patch.line1],
        ["line2", patch.line2],
        ["postal_code", patch.postalCode],
        ["is_default", patch.isDefault],
      ],
      4,
    );
    if (set.sql === "") {
      const { rows } = await q.query<AddressDb>(
        `select ${ADDRESS_COLS} from public.customer_addresses where shop_id = $1 and customer_id = $2 and id = $3`,
        [shopId, customerId, id],
      );
      return rows[0] ? toAddress(rows[0]) : null;
    }
    const { rows } = await q.query<AddressDb>(
      `update public.customer_addresses set ${set.sql} where shop_id = $1 and customer_id = $2 and id = $3 returning ${ADDRESS_COLS}`,
      [shopId, customerId, id, ...set.values],
    );
    return rows[0] ? toAddress(rows[0]) : null;
  },

  async deleteAddress(q, shopId, customerId, id) {
    const res = await q.query(
      "delete from public.customer_addresses where shop_id = $1 and customer_id = $2 and id = $3",
      [shopId, customerId, id],
    );
    return (res.rowCount ?? 0) > 0;
  },

  async clearDefault(q, shopId, customerId, exceptId) {
    await q.query(
      "update public.customer_addresses set is_default = false where shop_id = $1 and customer_id = $2 and is_default and ($3::uuid is null or id <> $3::uuid)",
      [shopId, customerId, exceptId],
    );
  },

  async identities(q, shopId, customerId) {
    const { rows } = await q.query<IdentityRow>(
      "select id, channel_key, handle from public.channel_identities where shop_id = $1 and customer_id = $2 order by created_at, id",
      [shopId, customerId],
    );
    return rows;
  },

  async conversationIds(q, shopId, customerId) {
    const { rows } = await q.query<{ id: string }>(
      "select id from public.conversations where shop_id = $1 and customer_id = $2 order by coalesce(last_message_at, created_at) desc, id",
      [shopId, customerId],
    );
    return rows.map((r) => r.id);
  },
};
