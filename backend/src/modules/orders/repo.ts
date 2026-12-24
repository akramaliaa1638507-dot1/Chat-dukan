import type { OrderPaidCheck } from "./fulfilment.js";
import type { Queryable } from "../../db/pool.js";
import type { OrderTotals, PricedLine, PricedVariant } from "@chatdukan/shared";

/**
 * Phase 100: the storage of orders. Every function runs on the Queryable of an open SHOP transaction (row security on) and every statement names the
 * shop. Money comes back as safe numbers. A change to an order carries the version it expects (`where version = $n`) so two writers cannot overwrite
 * each other; `null` answers mean "the order was not in that state any more".
 */
export interface OrderRow {
  id: string;
  orderNumber: number;
  customerId: string;
  status: string;
  currency: string;
  subtotalMinor: number;
  discountMinor: number;
  deliveryFeeMinor: number;
  taxMinor: number;
  totalMinor: number;
  shippingAddress: Record<string, unknown>;
  customerSnapshot: Record<string, unknown>;
  placedByType: string;
  version: number;
  idempotencyKey: string;
  createdAt: string;
}
export interface OrderItemRow {
  variantId: string | null;
  productName: string;
  variantName: string | null;
  sku: string | null;
  unitPriceMinor: number;
  quantity: number;
  lineTotalMinor: number;
}
export interface ShopOrderSettings {
  currency: string;
  orderMode: string;
  autoLimitMinor: number | null;
}
export interface CustomerLite {
  id: string;
  displayName: string | null;
  phoneE164: string | null;
  anonymized: boolean;
}
export interface NewOrder {
  customerId: string;
  currency: string;
  totals: OrderTotals;
  shippingAddress: Record<string, unknown>;
  customerSnapshot: Record<string, unknown>;
  placedByType: "merchant";
  idempotencyKey: string;
  sourceChannelKey: string | null;
}

export interface OrdersRepo {
  settings(q: Queryable, shopId: string): Promise<ShopOrderSettings | null>;
  variants(
    q: Queryable,
    shopId: string,
    ids: readonly string[],
  ): Promise<Map<string, PricedVariant>>;
  customer(q: Queryable, shopId: string, id: string): Promise<CustomerLite | null>;
  address(
    q: Queryable,
    shopId: string,
    customerId: string,
    addressId: string,
  ): Promise<Record<string, unknown> | null>;
  findByKey(q: Queryable, shopId: string, key: string): Promise<OrderRow | null>;
  get(q: Queryable, shopId: string, id: string, lock: boolean): Promise<OrderRow | null>;
  items(q: Queryable, shopId: string, orderId: string): Promise<OrderItemRow[]>;
  insert(q: Queryable, shopId: string, o: NewOrder): Promise<OrderRow>;
  insertItems(
    q: Queryable,
    shopId: string,
    orderId: string,
    lines: readonly PricedLine[],
  ): Promise<void>;
  replaceItems(
    q: Queryable,
    shopId: string,
    orderId: string,
    lines: readonly PricedLine[],
  ): Promise<void>;
  /** draft -> awaiting_confirmation with the (possibly new) totals, in ONE statement. Null when the version moved or the order is not a draft. */
  submit(
    q: Queryable,
    shopId: string,
    id: string,
    version: number,
    totals: OrderTotals,
  ): Promise<OrderRow | null>;
  /** One status change from `from` to `to`, adding 1 to the version. A cancellation carries its reason. Null when the version or the status is not as expected. */
  transition(
    q: Queryable,
    shopId: string,
    id: string,
    t: { version: number; from: string; to: string; cancelReason: string | null },
  ): Promise<OrderRow | null>;
}

const num = (v: string | number): number => Number(v);
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
interface OrderDb {
  id: string;
  order_number: string | number;
  customer_id: string;
  status: string;
  currency: string;
  subtotal_minor: string | number;
  discount_minor: string | number;
  delivery_fee_minor: string | number;
  tax_minor: string | number;
  total_minor: string | number;
  shipping_address: Record<string, unknown>;
  customer_snapshot: Record<string, unknown>;
  placed_by_type: string;
  version: number;
  idempotency_key: string;
  created_at: Date | string;
}
const COLS =
  "id, order_number, customer_id, status, currency, subtotal_minor, discount_minor, delivery_fee_minor, tax_minor, total_minor, shipping_address, customer_snapshot, placed_by_type, version, idempotency_key, created_at";
const toOrder = (r: OrderDb): OrderRow => ({
  id: r.id,
  orderNumber: num(r.order_number),
  customerId: r.customer_id,
  status: r.status,
  currency: r.currency,
  subtotalMinor: num(r.subtotal_minor),
  discountMinor: num(r.discount_minor),
  deliveryFeeMinor: num(r.delivery_fee_minor),
  taxMinor: num(r.tax_minor),
  totalMinor: num(r.total_minor),
  shippingAddress: r.shipping_address,
  customerSnapshot: r.customer_snapshot,
  placedByType: r.placed_by_type,
  version: r.version,
  idempotencyKey: r.idempotency_key,
  createdAt: iso(r.created_at),
});

export const pgOrdersRepo: OrdersRepo = {
  async settings(q, shopId) {
    const { rows } = await q.query<{
      currency: string;
      order_mode: string | null;
      limit: string | number | null;
    }>(
      `select s.default_currency as currency, st.order_mode, st.auto_order_limit_minor as "limit"
         from public.shops s left join public.shop_settings st on st.shop_id = s.id where s.id = $1`,
      [shopId],
    );
    const r = rows[0];
    return r
      ? {
          currency: r.currency,
          orderMode: r.order_mode ?? "approval",
          autoLimitMinor: r.limit === null ? null : num(r.limit),
        }
      : null;
  },
  async variants(q, shopId, ids) {
    const out = new Map<string, PricedVariant>();
    if (ids.length === 0) return out;
    const { rows } = await q.query<{
      id: string;
      vname: string;
      sku: string | null;
      price: string | number;
      attributes: Record<string, unknown>;
      vstatus: string;
      pname: string;
      pstatus: string;
      min_q: string | number;
      step: string | number;
    }>(
      `select v.id, v.name as vname, v.sku, v.price_minor as price, v.attributes, v.status as vstatus, p.name as pname, p.status as pstatus, v.min_quantity as min_q, v.quantity_step as step
         from public.product_variants v join public.products p on p.shop_id = v.shop_id and p.id = v.product_id
        where v.shop_id = $1 and v.id = any($2::uuid[])`,
      [shopId, ids],
    );
    for (const r of rows) {
      out.set(r.id, {
        id: r.id,
        productName: r.pname,
        variantName: r.vname,
        sku: r.sku,
        unitPriceMinor: num(r.price),
        attributes: r.attributes,
        minQuantity: num(r.min_q),
        quantityStep: num(r.step),
        sellable: r.vstatus === "active" && r.pstatus === "active",
      });
    }
    return out;
  },
  async customer(q, shopId, id) {
    const { rows } = await q.query<{
      id: string;
      display_name: string | null;
      phone_e164: string | null;
      anonymized_at: Date | string | null;
    }>(
      "select id, display_name, phone_e164, anonymized_at from public.customers where shop_id = $1 and id = $2",
      [shopId, id],
    );
    const r = rows[0];
    return r
      ? {
          id: r.id,
          displayName: r.display_name,
          phoneE164: r.phone_e164,
          anonymized: r.anonymized_at !== null,
        }
      : null;
  },
  async address(q, shopId, customerId, addressId) {
    const { rows } = await q.query<{
      country_code: string;
      city: string;
      line1: string;
      line2: string | null;
      postal_code: string | null;
    }>(
      "select country_code, city, line1, line2, postal_code from public.customer_addresses where shop_id = $1 and customer_id = $2 and id = $3",
      [shopId, customerId, addressId],
    );
    const r = rows[0];
    return r
      ? {
          country_code: r.country_code,
          city: r.city,
          line1: r.line1,
          line2: r.line2,
          postal_code: r.postal_code,
        }
      : null;
  },
  async findByKey(q, shopId, key) {
    const { rows } = await q.query<OrderDb>(
      `select ${COLS} from public.orders where shop_id = $1 and idempotency_key = $2`,
      [shopId, key],
    );
    return rows[0] ? toOrder(rows[0]) : null;
  },
  async get(q, shopId, id, lock) {
    const { rows } = await q.query<OrderDb>(
      `select ${COLS} from public.orders where shop_id = $1 and id = $2${lock ? " for update" : ""}`,
      [shopId, id],
    );
    return rows[0] ? toOrder(rows[0]) : null;
  },
  async items(q, shopId, orderId) {
    const { rows } = await q.query<{
      variant_id: string | null;
      product_name_snapshot: string;
      variant_name_snapshot: string | null;
      sku_snapshot: string | null;
      unit_price_minor: string | number;
      quantity: number;
      line_total_minor: string | number;
    }>(
      "select variant_id, product_name_snapshot, variant_name_snapshot, sku_snapshot, unit_price_minor, quantity, line_total_minor from public.order_items where shop_id = $1 and order_id = $2 order by created_at, id",
      [shopId, orderId],
    );
    return rows.map((r) => ({
      variantId: r.variant_id,
      productName: r.product_name_snapshot,
      variantName: r.variant_name_snapshot,
      sku: r.sku_snapshot,
      unitPriceMinor: num(r.unit_price_minor),
      quantity: r.quantity,
      lineTotalMinor: num(r.line_total_minor),
    }));
  },
  async insert(q, shopId, o) {
    const t = o.totals;
    const { rows } = await q.query<OrderDb>(
      `insert into public.orders (shop_id, customer_id, source_channel_key, currency, subtotal_minor, discount_minor, delivery_fee_minor, tax_minor, total_minor, shipping_address, customer_snapshot, placed_by_type, idempotency_key)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::jsonb, $12, $13) returning ${COLS}`,
      [
        shopId,
        o.customerId,
        o.sourceChannelKey,
        o.currency,
        t.subtotalMinor,
        t.discountMinor,
        t.deliveryFeeMinor,
        t.taxMinor,
        t.totalMinor,
        JSON.stringify(o.shippingAddress),
        JSON.stringify(o.customerSnapshot),
        o.placedByType,
        o.idempotencyKey,
      ],
    );
    return toOrder(rows[0] as OrderDb);
  },
  async insertItems(q, shopId, orderId, lines) {
    for (const l of lines) {
      await q.query(
        `insert into public.order_items (shop_id, order_id, variant_id, product_name_snapshot, variant_name_snapshot, sku_snapshot, unit_price_minor, quantity, line_total_minor, attributes_snapshot)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)`,
        [
          shopId,
          orderId,
          l.variantId,
          l.productName,
          l.variantName,
          l.sku,
          l.unitPriceMinor,
          l.quantity,
          l.lineTotalMinor,
          JSON.stringify(l.attributes),
        ],
      );
    }
  },
  async replaceItems(q, shopId, orderId, lines) {
    await q.query("delete from public.order_items where shop_id = $1 and order_id = $2", [
      shopId,
      orderId,
    ]);
    await pgOrdersRepo.insertItems(q, shopId, orderId, lines);
  },
  async submit(q, shopId, id, version, t) {
    const { rows } = await q.query<OrderDb>(
      `update public.orders set status = 'awaiting_confirmation', subtotal_minor = $4, discount_minor = $5, delivery_fee_minor = $6, tax_minor = $7, total_minor = $8, version = version + 1
        where shop_id = $1 and id = $2 and version = $3 and status = 'draft' returning ${COLS}`,
      [
        shopId,
        id,
        version,
        t.subtotalMinor,
        t.discountMinor,
        t.deliveryFeeMinor,
        t.taxMinor,
        t.totalMinor,
      ],
    );
    return rows[0] ? toOrder(rows[0]) : null;
  },
  async transition(q, shopId, id, t) {
    const { rows } = await q.query<OrderDb>(
      `update public.orders set status = $5, cancel_reason = $6, version = version + 1
        where shop_id = $1 and id = $2 and version = $3 and status = $4 returning ${COLS}`,
      [shopId, id, t.version, t.from, t.to, t.cancelReason],
    );
    return rows[0] ? toOrder(rows[0]) : null;
  },
};

/** Phase 116: has this order been paid? Here because only this file of the module runs SQL. */
export const pgOrderPaid: OrderPaidCheck = async (q, shopId, orderId) => {
  const { rows } = await q.query<{ ok: boolean }>(
    "select exists (select 1 from public.payments where shop_id = $1 and order_id = $2 and status in ('confirmed', 'partially_refunded')) as ok",
    [shopId, orderId],
  );
  return rows[0]?.ok === true;
};
