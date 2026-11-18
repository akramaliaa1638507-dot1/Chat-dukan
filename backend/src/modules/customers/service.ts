import { getCountryPack } from "@chatdukan/shared";
import type {
  CreateAddressRequest,
  CreateCustomerRequest,
  CustomerAddress,
  CustomerDetail,
  CustomerPage,
  CustomerSummary,
  ListCustomersQuery,
  UpdateAddressRequest,
  UpdateCustomerRequest,
} from "@chatdukan/shared";
import { writeAudit } from "../../audit/audit-log.js";
import type { Queryable, TxRunner } from "../../db/pool.js";
import { HttpError } from "../../problem.js";
import { AddressLimitError, DuplicatePhoneError } from "./repo.js";
import type {
  AddressPatch,
  AddressRow,
  CustomerPatch,
  CustomerRow,
  CustomersRepo,
} from "./repo.js";

/** Facts about the shop, from the verified membership (never from the client). The country picks the phone number rules. */
export interface CustomersShop {
  id: string;
  country: string;
}

export interface CustomersService {
  list(userId: string, shop: CustomersShop, query: ListCustomersQuery): Promise<CustomerPage>;
  get(userId: string, shop: CustomersShop, customerId: string): Promise<CustomerDetail>;
  create(
    userId: string,
    shop: CustomersShop,
    body: CreateCustomerRequest,
    requestId?: string,
  ): Promise<CustomerDetail>;
  update(
    userId: string,
    shop: CustomersShop,
    customerId: string,
    body: UpdateCustomerRequest,
    requestId?: string,
  ): Promise<CustomerDetail>;
  addAddress(
    userId: string,
    shop: CustomersShop,
    customerId: string,
    body: CreateAddressRequest,
    requestId?: string,
  ): Promise<CustomerAddress>;
  updateAddress(
    userId: string,
    shop: CustomersShop,
    customerId: string,
    addressId: string,
    body: UpdateAddressRequest,
    requestId?: string,
  ): Promise<CustomerAddress>;
  deleteAddress(
    userId: string,
    shop: CustomersShop,
    customerId: string,
    addressId: string,
    requestId?: string,
  ): Promise<void>;
}

const unavailable = <T extends object>(): T =>
  new Proxy({} as T, {
    get: () => () =>
      Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured")),
  });
export const unavailableCustomersService: CustomersService = unavailable<CustomersService>();

const notFound = () => new HttpError(404, "customer_not_found", "Customer not found");
const addressNotFound = () => new HttpError(404, "address_not_found", "Address not found");
const anonymized = () =>
  new HttpError(409, "customer_anonymized", "This customer was erased and cannot be changed");
const badPhone = () =>
  new HttpError(
    422,
    "invalid_phone",
    "Not a valid phone number for this shop's country",
    undefined,
    {},
    [{ path: "phone", message: "Not a valid phone number" }],
  );

export const toSummary = (r: CustomerRow): CustomerSummary => ({
  id: r.id,
  display_name: r.display_name,
  phone_e164: r.phone_e164,
  email: r.email,
  language_code: r.language_code,
  source: r.source,
  anonymized: r.anonymized_at !== null,
  created_at: r.created_at,
  updated_at: r.updated_at,
});

const toAddress = (r: AddressRow): CustomerAddress => ({ ...r });

/** Turns what a person typed into E.164 with the pack of the shop's country. An unknown country falls back to the generic rule. */
export function normalizePhoneFor(country: string, input: string): string | null {
  const pack = getCountryPack(country);
  return pack ? pack.normalizePhone(input) : null;
}

/**
 * Reading needs conversations.read, changing a customer messages.send (checked in the route; no separate customer permission exists,
 * brief item 157). Every change is one transaction with its audit row. The audit row names the fields that changed, never their
 * values: a name, number or e-mail must not be copied into a log that outlives the customer.
 */
export function createCustomersService(deps: {
  tx: TxRunner;
  repo: CustomersRepo;
}): CustomersService {
  const { tx, repo } = deps;

  async function detail(q: Queryable, shopId: string, row: CustomerRow): Promise<CustomerDetail> {
    const [addresses, identities, conversationIds] = await Promise.all([
      repo.addresses(q, shopId, row.id),
      repo.identities(q, shopId, row.id),
      repo.conversationIds(q, shopId, row.id),
    ]);
    return {
      ...toSummary(row),
      addresses: addresses.map(toAddress),
      identities,
      conversation_ids: conversationIds,
    };
  }

  async function mustGet(q: Queryable, shopId: string, id: string): Promise<CustomerRow> {
    const row = await repo.get(q, shopId, id);
    if (!row) throw notFound();
    return row;
  }

  async function mustGetEditable(q: Queryable, shopId: string, id: string): Promise<CustomerRow> {
    const row = await mustGet(q, shopId, id);
    if (row.anonymized_at !== null) throw anonymized();
    return row;
  }

  return {
    list: (userId, shop, query) =>
      tx.inShopTx(userId, shop.id, async (q) => {
        const { rows, total } = await repo.list(q, shop.id, {
          ...(query.q ? { search: query.q } : {}),
          limit: query.limit,
          offset: query.offset,
        });
        return { customers: rows.map(toSummary), total, limit: query.limit, offset: query.offset };
      }),

    get: (userId, shop, customerId) =>
      tx.inShopTx(userId, shop.id, async (q) =>
        detail(q, shop.id, await mustGet(q, shop.id, customerId)),
      ),

    async create(userId, shop, body, requestId) {
      let phone: string | null = null;
      if (body.phone !== undefined) {
        phone = normalizePhoneFor(shop.country, body.phone);
        if (phone === null) throw badPhone();
      }
      try {
        return await tx.inShopTx(userId, shop.id, async (q) => {
          const row = await repo.insert(q, shop.id, {
            displayName: body.display_name ?? null,
            phone,
            email: body.email ?? null,
            languageCode: body.language_code ?? null,
            source: "merchant",
            createdBy: userId,
          });
          await writeAudit(q, {
            shopId: shop.id,
            actor: { type: "user", id: userId },
            action: "customer.create",
            entityType: "customer",
            entityId: row.id,
            after: {
              source: "merchant",
              fields: Object.keys(body).filter(
                (k) => (body as Record<string, unknown>)[k] !== undefined,
              ),
            },
            ...(requestId ? { requestId } : {}),
          });
          return detail(q, shop.id, row);
        });
      } catch (err) {
        if (err instanceof DuplicatePhoneError)
          throw new HttpError(
            409,
            "phone_in_use",
            "Another customer already has this phone number",
            undefined,
            {},
            [{ path: "phone", message: "Already in use" }],
          );
        throw err;
      }
    },

    async update(userId, shop, customerId, body, requestId) {
      const patch: CustomerPatch = {};
      if (body.display_name !== undefined) patch.displayName = body.display_name;
      if (body.email !== undefined) patch.email = body.email;
      if (body.language_code !== undefined) patch.languageCode = body.language_code;
      if (body.phone !== undefined) {
        if (body.phone === null) patch.phone = null;
        else {
          const phone = normalizePhoneFor(shop.country, body.phone);
          if (phone === null) throw badPhone();
          patch.phone = phone;
        }
      }
      try {
        return await tx.inShopTx(userId, shop.id, async (q) => {
          const before = await mustGetEditable(q, shop.id, customerId);
          const after = {
            display_name: patch.displayName !== undefined ? patch.displayName : before.display_name,
            phone_e164: patch.phone !== undefined ? patch.phone : before.phone_e164,
            email: patch.email !== undefined ? patch.email : before.email,
          };
          if (after.display_name === null && after.phone_e164 === null && after.email === null) {
            throw new HttpError(
              422,
              "customer_needs_contact",
              "A customer needs a name, a phone number or an e-mail",
              undefined,
              {},
              [{ path: "display_name", message: "Keep at least one of name, phone or e-mail" }],
            );
          }
          const row = await repo.update(q, shop.id, customerId, patch);
          if (!row) throw notFound();
          await writeAudit(q, {
            shopId: shop.id,
            actor: { type: "user", id: userId },
            action: "customer.update",
            entityType: "customer",
            entityId: customerId,
            after: {
              fields: Object.keys(body).filter(
                (k) => (body as Record<string, unknown>)[k] !== undefined,
              ),
            },
            ...(requestId ? { requestId } : {}),
          });
          return detail(q, shop.id, row);
        });
      } catch (err) {
        if (err instanceof DuplicatePhoneError)
          throw new HttpError(
            409,
            "phone_in_use",
            "Another customer already has this phone number",
            undefined,
            {},
            [{ path: "phone", message: "Already in use" }],
          );
        throw err;
      }
    },

    async addAddress(userId, shop, customerId, body, requestId) {
      try {
        return await tx.inShopTx(userId, shop.id, async (q) => {
          await mustGetEditable(q, shop.id, customerId);
          // The first address of a customer is the default one, whatever the body says.
          const first = (await repo.countAddresses(q, shop.id, customerId)) === 0;
          const makeDefault = first || body.is_default === true;
          if (makeDefault) await repo.clearDefault(q, shop.id, customerId, null);
          const row = await repo.insertAddress(q, shop.id, customerId, {
            label: body.label ?? null,
            countryCode: body.country_code,
            city: body.city,
            line1: body.line1,
            line2: body.line2 ?? null,
            postalCode: body.postal_code ?? null,
            isDefault: makeDefault,
          });
          await writeAudit(q, {
            shopId: shop.id,
            actor: { type: "user", id: userId },
            action: "customer.address.add",
            entityType: "customer",
            entityId: customerId,
            after: { address_id: row.id, is_default: row.is_default },
            ...(requestId ? { requestId } : {}),
          });
          return toAddress(row);
        });
      } catch (err) {
        if (err instanceof AddressLimitError)
          throw new HttpError(409, "address_limit", "A customer can have at most 10 addresses");
        throw err;
      }
    },

    updateAddress: (userId, shop, customerId, addressId, body, requestId) =>
      tx.inShopTx(userId, shop.id, async (q) => {
        await mustGetEditable(q, shop.id, customerId);
        const patch: AddressPatch = {};
        if (body.label !== undefined) patch.label = body.label;
        if (body.country_code !== undefined) patch.countryCode = body.country_code;
        if (body.city !== undefined) patch.city = body.city;
        if (body.line1 !== undefined) patch.line1 = body.line1;
        if (body.line2 !== undefined) patch.line2 = body.line2;
        if (body.postal_code !== undefined) patch.postalCode = body.postal_code;
        if (body.is_default !== undefined) patch.isDefault = body.is_default;
        // Making an address the default turns the flag off on the others first (one default per customer, partial unique index).
        if (patch.isDefault === true) await repo.clearDefault(q, shop.id, customerId, addressId);
        const row = await repo.updateAddress(q, shop.id, customerId, addressId, patch);
        if (!row) throw addressNotFound();
        await writeAudit(q, {
          shopId: shop.id,
          actor: { type: "user", id: userId },
          action: "customer.address.update",
          entityType: "customer",
          entityId: customerId,
          after: {
            address_id: addressId,
            fields: Object.keys(body).filter(
              (k) => (body as Record<string, unknown>)[k] !== undefined,
            ),
          },
          ...(requestId ? { requestId } : {}),
        });
        return toAddress(row);
      }),

    deleteAddress: (userId, shop, customerId, addressId, requestId) =>
      tx.inShopTx(userId, shop.id, async (q) => {
        await mustGetEditable(q, shop.id, customerId);
        if (!(await repo.deleteAddress(q, shop.id, customerId, addressId))) throw addressNotFound();
        await writeAudit(q, {
          shopId: shop.id,
          actor: { type: "user", id: userId },
          action: "customer.address.delete",
          entityType: "customer",
          entityId: customerId,
          after: { address_id: addressId },
          ...(requestId ? { requestId } : {}),
        });
      }),
  };
}
