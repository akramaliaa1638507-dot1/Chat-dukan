import {
  checkTransition,
  confirmationPath,
  invalidTransitionBody,
  isOrderStatus,
  priceOrder,
  pricesChanged,
} from "@chatdukan/shared";
import type { OrderStatus, PricingIssue } from "@chatdukan/shared";
import { writeAudit } from "../../audit/audit-log.js";
import type { Queryable, TxRunner } from "../../db/pool.js";
import { HttpError } from "../../problem.js";
import type { OrderItemRow, OrderRow, OrdersRepo } from "./repo.js";
import { createDraftSchema, orderIdSchema, submitSchema } from "./schemas.js";
import type { CreateDraftInput } from "./schemas.js";

/**
 * Phase 100 (old name 35, part 1): creating an order and sending it to the customer for confirmation. Every call is ONE shop transaction by the
 * verified person; the database checks `orders.create` again (row policies) and the state machine (trigger of migration 45). Prices are read from the
 * catalog here and never taken from the request. The acceptance (stock, outbox, approval) is the next phase; nothing here holds stock.
 */
export interface OrderItemView {
  variantId: string | null;
  productName: string;
  variantName: string | null;
  sku: string | null;
  unitPriceMinor: number;
  quantity: number;
  lineTotalMinor: number;
}
export interface OrderView {
  id: string;
  orderNumber: number;
  status: OrderStatus;
  currency: string;
  customerId: string;
  version: number;
  placedByType: string;
  createdAt: string;
  subtotalMinor: number;
  discountMinor: number;
  deliveryFeeMinor: number;
  taxMinor: number;
  totalMinor: number;
  shippingAddress: Record<string, unknown>;
  customerSnapshot: Record<string, unknown>;
  items: OrderItemView[];
}
export interface SubmitResult {
  order: OrderView;
  /** A catalog price (or the sellable state) changed while the order was a draft: the totals were recalculated. The customer must see the new total. */
  priceChanged: boolean;
  /** Where the order goes when the customer confirms: `accepted` (auto mode, within the limit) or `awaiting_approval` (the merchant decides). */
  confirmationPath: "accepted" | "awaiting_approval";
}

export interface OrdersService {
  createDraft(
    userId: string,
    shop: { id: string },
    body: unknown,
    requestId?: string,
  ): Promise<{ order: OrderView; created: boolean }>;
  get(userId: string, shop: { id: string }, orderId: string): Promise<OrderView>;
  submitForConfirmation(
    userId: string,
    shop: { id: string },
    orderId: string,
    body: unknown,
    requestId?: string,
  ): Promise<SubmitResult>;
}

const unavailable = <T extends object>(): T =>
  new Proxy({} as T, {
    get: () => () =>
      Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured")),
  });
export const unavailableOrdersService: OrdersService = unavailable<OrdersService>();

const notFound = (): HttpError => new HttpError(404, "order_not_found", "Order not found");
const invalid = (issues: { path: PropertyKey[]; message: string }[]): HttpError =>
  new HttpError(
    422,
    "validation_error",
    "Validation failed",
    undefined,
    {},
    issues.map((i) => ({ path: i.path.map(String).join("."), message: i.message })),
  );
const pricingError = (issues: PricingIssue[]): HttpError =>
  new HttpError(
    422,
    "order_not_valid",
    "The order cannot be priced",
    undefined,
    {},
    issues.map((i) => ({ path: i.variantId ?? "order", message: i.code })),
  );

/** Refusals of the orders trigger and constraints (migration 45) as clear answers. Anything else goes to the error handler. */
export function mapOrderDbError(err: unknown): unknown {
  const code =
    typeof err === "object" && err !== null ? (err as { code?: unknown }).code : undefined;
  switch (code) {
    case "42501":
    case "CD090":
      return new HttpError(403, "forbidden", "You may not create or change orders in this shop");
    case "CD084":
    case "CD088":
      return new HttpError(409, "invalid_transition", "The order cannot move to that state");
    case "CD085":
    case "23505":
      return new HttpError(
        409,
        "version_conflict",
        "The order was changed by someone else; reload it",
      );
    case "CD086":
      return new HttpError(409, "order_frozen", "The figures of this order can no longer change");
    case "23503":
      return new HttpError(
        422,
        "validation_error",
        "The customer or the address does not belong to this shop",
      );
    case "23514":
      return new HttpError(
        422,
        "validation_error",
        "The order does not meet the rules of the database",
      );
    default:
      return err;
  }
}

export const toView = (o: OrderRow, items: readonly OrderItemRow[]): OrderView => ({
  id: o.id,
  orderNumber: o.orderNumber,
  status: isOrderStatus(o.status) ? o.status : "draft",
  currency: o.currency,
  customerId: o.customerId,
  version: o.version,
  placedByType: o.placedByType,
  createdAt: o.createdAt,
  subtotalMinor: o.subtotalMinor,
  discountMinor: o.discountMinor,
  deliveryFeeMinor: o.deliveryFeeMinor,
  taxMinor: o.taxMinor,
  totalMinor: o.totalMinor,
  shippingAddress: o.shippingAddress,
  customerSnapshot: o.customerSnapshot,
  items: items.map((i) => ({ ...i })),
});

export function createOrdersService(deps: { tx: TxRunner; repo: OrdersRepo }): OrdersService {
  const { tx, repo } = deps;
  const run = async <T>(
    userId: string,
    shopId: string,
    fn: (q: Queryable) => Promise<T>,
  ): Promise<T> => {
    try {
      return await tx.inShopTx(userId, shopId, fn);
    } catch (err) {
      throw mapOrderDbError(err);
    }
  };
  const pricingInput = (items: readonly OrderItemRow[]) =>
    items.flatMap((i) =>
      i.variantId === null ? [] : [{ variantId: i.variantId, quantity: i.quantity }],
    );

  return {
    createDraft: (userId, shop, body, requestId) =>
      run(userId, shop.id, async (q) => {
        const p = createDraftSchema.safeParse(body);
        if (!p.success) throw invalid(p.error.issues);
        const input: CreateDraftInput = p.data;

        // A repeated request (same key) answers with the order that exists, if it is the same request.
        const existing = await repo.findByKey(q, shop.id, input.idempotencyKey);
        if (existing) {
          const items = await repo.items(q, shop.id, existing.id);
          const same =
            existing.customerId === input.customerId &&
            items.length === input.lines.length &&
            input.lines.every((l) =>
              items.some((i) => i.variantId === l.variantId && i.quantity === l.quantity),
            );
          if (!same)
            throw new HttpError(
              409,
              "idempotency_conflict",
              "This key was already used for a different order",
            );
          return { order: toView(existing, items), created: false };
        }

        const settings = await repo.settings(q, shop.id);
        if (!settings) throw notFound();
        const customer = await repo.customer(q, shop.id, input.customerId);
        if (!customer || customer.anonymized)
          throw new HttpError(
            422,
            "customer_not_found",
            "The customer does not exist in this shop or was erased",
          );

        let shippingAddress: Record<string, unknown> = {};
        if (input.pickup) shippingAddress = { pickup: true };
        else if (input.addressId !== null) {
          const a = await repo.address(q, shop.id, customer.id, input.addressId);
          if (!a)
            throw new HttpError(
              422,
              "address_not_found",
              "The address does not belong to this customer",
            );
          shippingAddress = a;
        }

        const catalog = await repo.variants(
          q,
          shop.id,
          input.lines.map((l) => l.variantId),
        );
        const priced = priceOrder(input.lines, catalog, {
          discountMinor: input.discountMinor,
          deliveryFeeMinor: input.deliveryFeeMinor,
          taxMinor: 0,
        });
        if (!priced.ok) throw pricingError(priced.issues);

        const order = await repo.insert(q, shop.id, {
          customerId: customer.id,
          currency: settings.currency,
          totals: priced.totals,
          shippingAddress,
          customerSnapshot: { name: customer.displayName, phone: customer.phoneE164 },
          placedByType: "merchant",
          idempotencyKey: input.idempotencyKey,
          sourceChannelKey: input.sourceChannelKey,
        });
        await repo.insertItems(q, shop.id, order.id, priced.lines);
        await writeAudit(q, {
          shopId: shop.id,
          actor: { type: "user", id: userId },
          action: "order.create",
          entityType: "order",
          entityId: order.id,
          before: null,
          after: {
            order_number: order.orderNumber,
            total_minor: order.totalMinor,
            lines: priced.lines.length,
          },
          ...(requestId ? { requestId } : {}),
        });
        return { order: toView(order, await repo.items(q, shop.id, order.id)), created: true };
      }),

    get: (userId, shop, orderId) =>
      run(userId, shop.id, async (q) => {
        const id = orderIdSchema.safeParse(orderId);
        if (!id.success) throw notFound();
        const o = await repo.get(q, shop.id, id.data, false);
        if (!o) throw notFound();
        return toView(o, await repo.items(q, shop.id, o.id));
      }),

    submitForConfirmation: (userId, shop, orderId, body, requestId) =>
      run(userId, shop.id, async (q) => {
        const id = orderIdSchema.safeParse(orderId);
        if (!id.success) throw notFound();
        const b = submitSchema.safeParse(body);
        if (!b.success) throw invalid(b.error.issues);

        const o = await repo.get(q, shop.id, id.data, true);
        if (!o) throw notFound();
        if (o.status !== "draft") {
          const allowed = isOrderStatus(o.status)
            ? invalidTransitionBody(o.status, "awaiting_confirmation").allowed
            : [];
          throw new HttpError(
            409,
            "invalid_transition",
            "The order cannot move to that state",
            `Allowed next states: ${allowed.join(", ") || "none"}`,
          );
        }
        if (o.version !== b.data.expectedVersion)
          throw new HttpError(
            409,
            "version_conflict",
            "The order was changed by someone else; reload it",
          );
        // The backend itself is the actor of "validation passes" (docs/02 section 8).
        const verdict = checkTransition({
          from: "draft",
          to: "awaiting_confirmation",
          actor: "system",
        });
        if (!verdict.ok)
          throw new HttpError(409, "invalid_transition", "The order cannot move to that state");

        const customer = await repo.customer(q, shop.id, o.customerId);
        if (!customer || customer.anonymized)
          throw new HttpError(
            422,
            "customer_not_found",
            "The customer does not exist in this shop or was erased",
          );
        const hasDelivery =
          o.shippingAddress["pickup"] === true || typeof o.shippingAddress["line1"] === "string";
        if (!hasDelivery)
          throw new HttpError(
            422,
            "delivery_details_missing",
            "The order has no delivery address and is not a pickup",
          );

        const items = await repo.items(q, shop.id, o.id);
        const catalog = await repo.variants(
          q,
          shop.id,
          pricingInput(items).map((i) => i.variantId),
        );
        const priced = priceOrder(pricingInput(items), catalog, {
          discountMinor: o.discountMinor,
          deliveryFeeMinor: o.deliveryFeeMinor,
          taxMinor: o.taxMinor,
        });
        if (!priced.ok) throw pricingError(priced.issues);
        const priceChanged = pricesChanged(
          {
            lines: items.flatMap((i) =>
              i.variantId === null
                ? []
                : [
                    {
                      variantId: i.variantId,
                      unitPriceMinor: i.unitPriceMinor,
                      quantity: i.quantity,
                    },
                  ],
            ),
            totalMinor: o.totalMinor,
          },
          priced,
        );
        if (priceChanged) await repo.replaceItems(q, shop.id, o.id, priced.lines);

        const settings = await repo.settings(q, shop.id);
        if (!settings) throw notFound();
        const updated = await repo.submit(q, shop.id, o.id, o.version, priced.totals);
        if (!updated)
          throw new HttpError(
            409,
            "version_conflict",
            "The order was changed by someone else; reload it",
          );
        await writeAudit(q, {
          shopId: shop.id,
          actor: { type: "user", id: userId },
          action: "order.submit",
          entityType: "order",
          entityId: o.id,
          before: { status: "draft", total_minor: o.totalMinor },
          after: {
            status: "awaiting_confirmation",
            total_minor: updated.totalMinor,
            price_changed: priceChanged,
          },
          ...(requestId ? { requestId } : {}),
        });
        return {
          order: toView(updated, await repo.items(q, shop.id, o.id)),
          priceChanged,
          confirmationPath: confirmationPath(
            settings.orderMode,
            updated.totalMinor,
            settings.autoLimitMinor,
          ),
        };
      }),
  };
}
