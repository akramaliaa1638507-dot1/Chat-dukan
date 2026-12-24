import { pino } from "pino";
import { type Dispatcher, createDispatcher } from "../jobs/dispatcher.js";
import {
  type OutboxHandlerEntry,
  type WebhookHandlerEntry,
  createOutboxHandlerRegistry,
  createWebhookHandlerRegistry,
} from "../jobs/registry.js";
import { type JobRuntime, createJobRuntime } from "../jobs/runtime.js";
import type { MaintenanceRun } from "../jobs/maintenance.js";
import { QUEUES } from "../jobs/catalog.js";
import { createOutbox } from "../jobs/outbox.js";
import { createWebhookInbox } from "../webhooks/inbox.js";
import { FakeOutbox } from "./fake-outbox.js";
import { FakeJobQueue } from "./fake-queue.js";
import { FakePrivacyEnv } from "./fake-privacy.js";
import { FakeWebhookInbox } from "./fake-webhooks.js";

export const SHOP_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const SHOP_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
export const ACC_A = "a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1";
export const HASH = "ab".repeat(32);

/** Everything a job test needs, wired like the worker but with in-memory stand-ins. Nothing real is touched. */
export function makeJobEnv(
  o: {
    outboxEntries?: OutboxHandlerEntry[];
    webhookEntries?: WebhookHandlerEntry[];
    aiBlocked?: boolean;
    maintenance?: Record<string, MaintenanceRun>;
    shopRunning?: (shopId: string) => Promise<boolean>;
  } = {},
) {
  const env = new FakePrivacyEnv();
  const outboxRepo = new FakeOutbox(env);
  const inboxRepo = new FakeWebhookInbox(env, outboxRepo.clock);
  inboxRepo.addAccount({
    id: ACC_A,
    shop_id: SHOP_A,
    provider_key: "test_hook",
    external_account_id: "EXT-A",
  });
  const outbox = createOutbox({ tx: env.tx, repo: outboxRepo, random: () => 0 });
  const inbox = createWebhookInbox({ tx: env.tx, repo: inboxRepo, random: () => 0 });
  const queue = new FakeJobQueue();
  const logger = pino({ level: "silent" });
  const handlers = createOutboxHandlerRegistry(o.outboxEntries ?? []);
  const webhookHandlers = createWebhookHandlerRegistry(o.webhookEntries ?? []);
  const maintenance: Record<string, MaintenanceRun> = {};
  for (const q of QUEUES.filter((x) => x.source === "schedule"))
    maintenance[q.name] = o.maintenance?.[q.name] ?? (() => Promise.resolve({}));
  const dispatcher: Dispatcher = createDispatcher({
    outbox,
    inbox,
    queue,
    handlers,
    logger,
    aiBlocked: () => o.aiBlocked === true,
    ...(o.shopRunning ? { shopRunning: o.shopRunning } : {}),
  });
  const runtime: JobRuntime = createJobRuntime({
    tx: env.tx,
    queue,
    outbox,
    inbox,
    outboxHandlers: handlers,
    webhookHandlers,
    maintenance,
    logger,
    aiBlocked: () => o.aiBlocked === true,
    ...(o.shopRunning ? { shopRunning: o.shopRunning } : {}),
  });

  /** Writes an outbox event for a shop the way business code does: inside a transaction of that shop. */
  const write = (
    shopId: string,
    type: string,
    key: string,
    extra: {
      threadKey?: string;
      payload?: Record<string, string | number | boolean | null>;
      availableAt?: Date;
    } = {},
  ) =>
    env.tx.inJobTx(shopId, (q) =>
      outbox.enqueue(q, { shopId, eventType: type, idempotencyKey: key, ...extra }),
    );

  const putWebhook = (key: string) =>
    env.tx.inJobTx(null, (q) =>
      inboxRepo.accept(q, {
        providerKey: "test_hook",
        dedupeKey: key,
        eventType: "message",
        integrationAccountId: ACC_A,
        shopId: SHOP_A,
        externalAccountId: null,
        bodySha256: HASH,
        payload: { key },
        occurredAt: null,
      }),
    );

  return {
    env,
    outboxRepo,
    inboxRepo,
    outbox,
    inbox,
    queue,
    logger,
    handlers,
    dispatcher,
    runtime,
    write,
    putWebhook,
    clock: outboxRepo.clock,
  };
}
