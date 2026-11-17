import type { Logger } from "pino";
import type { Queryable } from "../db/pool.js";
import { DEFAULT_RETRY, type RetryPolicy, assertRetryPolicy } from "./backoff.js";
import { AGENT_RUN_EVENT_TYPE, CLAIM_MAX_ATTEMPTS, QUEUE, queueDef } from "./catalog.js";
import type { Outbox } from "./outbox.js";

/**
 * What a handler may use. The shop is fixed by the framework (the row the database leased), so a handler cannot work on another shop:
 *  - `inTx` opens a short transaction of THIS shop. Call it around reads and writes, never around a call to an outside service
 *    (docs/02 section 6 item 8): the usual shape is read in `inTx`, call the provider, write the result in a second `inTx`;
 *  - `outbox.enqueue(q, ...)` writes a follow-up event inside the same transaction as the change that causes it;
 *  - `signal` aborts when the worker is shutting down or the job ran out of time: stop and throw, the row will be tried again.
 * Every effect must be idempotent (docs/02 section 7): after a crash the same row can run again.
 */
export interface JobContext {
  shopId: string;
  inTx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  outbox: Pick<Outbox, "enqueue">;
  signal: AbortSignal;
  logger: Logger;
}

export interface OutboxEventView {
  id: string;
  eventType: string;
  aggregateType: string | null;
  aggregateId: string | null;
  threadKey: string | null;
  /** Ids and small flags only (outboxPayloadSchema). */
  payload: Record<string, unknown>;
  /** The attempt that is running now (1 for the first). */
  attempts: number;
}
export interface OutboxJobContext extends JobContext {
  event: OutboxEventView;
}
export type OutboxHandler = (ctx: OutboxJobContext) => Promise<void>;

export interface OutboxHandlerEntry {
  /** Dotted lower case words, for example "order.accepted". */
  eventType: string;
  /** A queue of the catalog whose source is "outbox". Default: outbox.deliver. */
  queue?: string;
  retry?: RetryPolicy;
  /** True for work that calls an AI provider: the emergency AI switch (AI_DISABLED_SCOPES) then leaves these rows pending. */
  ai?: boolean;
  handler: OutboxHandler;
}
export interface ResolvedOutboxHandler {
  eventType: string;
  queue: string;
  retry: RetryPolicy;
  ai: boolean;
  handler: OutboxHandler;
}

export interface OutboxHandlerRegistry {
  get(eventType: string): ResolvedOutboxHandler | undefined;
  list(): readonly ResolvedOutboxHandler[];
  /** Event types the emergency AI switch holds back. Always includes agent.run. */
  aiEventTypes(): readonly string[];
}

const EVENT_TYPE = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){0,3}$/;

/** Checks every entry when the worker starts, so a wrong registration fails at startup and not at the first event. */
export function createOutboxHandlerRegistry(
  entries: readonly OutboxHandlerEntry[],
): OutboxHandlerRegistry {
  const byType = new Map<string, ResolvedOutboxHandler>();
  for (const e of entries) {
    if (!EVENT_TYPE.test(e.eventType) || e.eventType.length > 64)
      throw new Error(
        `outbox handler "${e.eventType}": the event type must be dotted lower case words`,
      );
    if (byType.has(e.eventType))
      throw new Error(`outbox handler "${e.eventType}" is registered twice`);
    const queue = e.queue ?? QUEUE.outboxDeliver;
    const def = queueDef(queue);
    if (!def || def.source !== "outbox")
      throw new Error(
        `outbox handler "${e.eventType}": queue "${queue}" is not an outbox queue of the catalog`,
      );
    if (e.eventType === AGENT_RUN_EVENT_TYPE && (queue !== QUEUE.agentRun || e.ai !== true))
      throw new Error(
        `outbox handler "${e.eventType}" must use queue ${QUEUE.agentRun} and be marked ai`,
      );
    if (queue === QUEUE.agentRun && e.ai !== true)
      throw new Error(
        `outbox handler "${e.eventType}": the agent queue is for AI work and must be marked ai`,
      );
    const retry = e.retry ?? DEFAULT_RETRY;
    assertRetryPolicy(retry, `outbox handler "${e.eventType}"`);
    if (retry.maxAttempts > CLAIM_MAX_ATTEMPTS)
      throw new Error(
        `outbox handler "${e.eventType}": maxAttempts above ${CLAIM_MAX_ATTEMPTS} would never be reached`,
      );
    byType.set(e.eventType, {
      eventType: e.eventType,
      queue,
      retry,
      ai: e.ai === true,
      handler: e.handler,
    });
  }
  const aiTypes = [
    ...new Set([
      AGENT_RUN_EVENT_TYPE,
      ...[...byType.values()].filter((h) => h.ai).map((h) => h.eventType),
    ]),
  ];
  return {
    get: (t) => byType.get(t),
    list: () => [...byType.values()],
    aiEventTypes: () => aiTypes,
  };
}

/** Phase 33A registers the real `agent.run` handler here; until then no handler exists and the rows wait. */
export const outboxHandlers: OutboxHandlerRegistry = createOutboxHandlerRegistry([]);

// ---------------------------------------------------------------- webhook events

export interface WebhookEventView {
  id: string;
  providerKey: string;
  eventType: string;
  attempts: number;
}
export interface WebhookJobContext extends JobContext {
  event: WebhookEventView;
  /** The parsed provider payload (`{}` when it was already blanked). Personal data may be in it: never log it. */
  payload: unknown;
}
export type WebhookEventHandler = (ctx: WebhookJobContext) => Promise<void>;

export interface WebhookHandlerEntry {
  /** Same key as the provider of the webhook registry (webhooks/registry.ts). */
  providerKey: string;
  handler: WebhookEventHandler;
}
export interface WebhookHandlerRegistry {
  get(providerKey: string): WebhookEventHandler | undefined;
  keys(): readonly string[];
}

export function createWebhookHandlerRegistry(
  entries: readonly WebhookHandlerEntry[],
): WebhookHandlerRegistry {
  const byKey = new Map<string, WebhookEventHandler>();
  for (const e of entries) {
    if (!/^[a-z][a-z0-9_]{1,31}$/.test(e.providerKey))
      throw new Error(
        `webhook handler "${e.providerKey}": the provider key must be lower case letters, digits and underscores`,
      );
    if (byKey.has(e.providerKey))
      throw new Error(`webhook handler "${e.providerKey}" is registered twice`);
    byKey.set(e.providerKey, e.handler);
  }
  return { get: (k) => byKey.get(k), keys: () => [...byKey.keys()] };
}

/** Empty on purpose, like the provider registry: an adapter phase adds its provider and its handler together. */
export const webhookHandlers: WebhookHandlerRegistry = createWebhookHandlerRegistry([]);
