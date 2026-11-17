import type { Queryable } from "../../db/pool.js";
import { DATA_MAP } from "./data-map.js";

/** What a handler is asked about: one customer of one shop. The shop comes from the verified membership. */
export interface PrivacyContext {
  shopId: string;
  customerId: string;
  now: Date;
}

/**
 * A holder of customer data (messages, orders, ...) declares how to export and erase it. A handler works ONLY through
 * the Queryable it is given (the shop transaction, row level security on) and never calls an outside service inside it.
 * Order matters: register holders so that files are removed before the rows that point to them (docs/01 section 5).
 */
export interface PrivacyHandler {
  id: string;
  /** Tables (as in DATA_MAP) this handler covers. */
  tables: readonly string[];
  /** The customer's data as plain JSON. Size is capped by the service. */
  export(q: Queryable, ctx: PrivacyContext): Promise<unknown>;
  /** Deletes or anonymizes the customer's rows. Returns counts per kind of row. Omit for export-only holders. */
  erase?(q: Queryable, ctx: PrivacyContext): Promise<Record<string, number>>;
}

export class PrivacyHandlerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PrivacyHandlerError";
  }
}

const HANDLER_ID = /^[a-z][a-z0-9_]{1,40}$/;

export class PrivacyHandlerRegistry {
  private readonly handlers = new Map<string, PrivacyHandler>();

  register(handler: PrivacyHandler): void {
    if (!HANDLER_ID.test(handler.id))
      throw new PrivacyHandlerError(
        `handler id ${handler.id}: use lowercase letters, digits and _`,
      );
    if (this.handlers.has(handler.id))
      throw new PrivacyHandlerError(`handler ${handler.id} is registered twice`);
    if (handler.tables.length === 0)
      throw new PrivacyHandlerError(`handler ${handler.id} covers no table`);
    for (const t of handler.tables) {
      const entry = DATA_MAP.find((e) => e.table === t);
      if (!entry)
        throw new PrivacyHandlerError(
          `handler ${handler.id} names ${t}, which is not in the data map`,
        );
      if (entry.handlerId !== handler.id)
        throw new PrivacyHandlerError(
          `data map says ${t} is covered by ${entry.handlerId ?? "no handler"}, not ${handler.id}`,
        );
      if (entry.erase === "handler" && !handler.erase)
        throw new PrivacyHandlerError(`handler ${handler.id} must erase ${t}`);
    }
    this.handlers.set(handler.id, handler);
  }

  /** In registration order. */
  list(): PrivacyHandler[] {
    return [...this.handlers.values()];
  }
}
