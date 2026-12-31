import { z } from "zod";

/**
 * The catalog of queues (phase 18). Every queue is one job type of the isolation registry (isolation/registry.ts JOB_TYPES). A queue
 * is the place where pg-boss runs work; WHAT runs is chosen by a handler registry (registry.ts), which later phases fill.
 *
 * Rules for every job (docs/02 section 36):
 *  - job data carries ids only: `{ eventId, shopId }`. Never message text, names or contact details. A handler loads what it needs by id,
 *    inside a transaction of its own shop, so a job can never read another shop's rows;
 *  - a shop job never chooses its shop: the shop comes from the row the database leased, not from the data a caller sent;
 *  - nothing calls an external service inside a database transaction.
 */

export type QueueSource =
  /** Rows of private.outbox_events (the dispatcher leases a row and sends one job for it). */
  | "outbox"
  /** Rows of private.webhook_events (same). */
  | "webhook"
  /** A cron schedule kept by pg-boss; no row. */
  | "schedule";

export interface QueueDef {
  /** The pg-boss queue name and the job type name in the isolation registry. Lower case words and dots or underscores. */
  name: string;
  /** "shop": the job belongs to one shop and runs in that shop's transaction. "platform": no shop (maintenance sweeps over many shops). */
  scope: "shop" | "platform";
  source: QueueSource;
  /** Jobs of this queue that ONE worker process runs at the same time. The total grows with the number of worker processes. */
  concurrency: number;
  /** Seconds before pg-boss gives up on a running job. The row lease is longer (see leaseSecondsFor). */
  timeoutSeconds: number;
  /** Cron expression (UTC) for `schedule` queues. */
  cron?: string;
}

export const QUEUE = {
  /** Generic delivery of outbox events: reply to a customer, tell the merchant, sync to a store, update usage (handlers come with later phases). */
  outboxDeliver: "outbox.deliver",
  /** One accepted webhook event of a provider (adapters come with phases 22 and later). */
  webhookProcess: "webhook.process",
  /** One turn of an AI agent. Own queue so AI work has its own concurrency, tied to provider limits (docs/03 section 12 item 4). Handler: phase 33A. */
  agentRun: "agent.run",
  stockExpire: "maintenance.stock_expire",
  stockDrift: "maintenance.stock_drift",
  shopifyReconcile: "maintenance.shopify_reconcile",
  woocommerceSync: "maintenance.woocommerce_sync",
  googleSheetsSync: "maintenance.google_sheets_sync",
  purgePayloads: "maintenance.purge_webhook_payloads",
  purgeOutbox: "maintenance.purge_outbox",
  purgeRequestKeys: "maintenance.purge_request_keys",
  rewrapCredentials: "maintenance.rewrap_credentials",
  queueStats: "maintenance.queue_stats",
  /** Expiry of customer data by each shop's retention choices (phase 19: chat messages and media). */
  retention: "maintenance.retention",
  /** Deletes the files of customer media marked `pending_delete` (phase 22F-2, brief item 154). */
  mediaDelete: "maintenance.media_delete",
  /** Closes action proposals nobody closed: expired ones and ones lost while executing (phase 33C-3b-2, docs/05 section 7.2d). */
  proposalSweep: "maintenance.proposal_sweep",
  /** The nightly platform reports of the Company AI: make them, email them, alert on a failure, purge after 12 months (phase 95, docs/05 section 9.7c). */
  platformReports: "maintenance.platform_reports",
  /** Erases accounts whose 14 day wait is over (phase 161, docs/13). */
  accountErase: "maintenance.account_erase",
  /** Nightly courier reliability counts (phase 176, docs/15). */
  courierReliability: "maintenance.courier_reliability",
  /** Hourly problem detection of deliveries (phase 178, docs/16). */
  deliveryExceptions: "maintenance.delivery_exceptions",
  /** Evaluates one waiting shared prompt (phase 266). */
  platformPromptEval: "maintenance.platform_prompt_eval",
  /** Emails staff about health alerts (phase 255). */
  healthAlert: "maintenance.health_alert",
} as const;

export const QUEUES: readonly QueueDef[] = [
  { name: QUEUE.outboxDeliver, scope: "shop", source: "outbox", concurrency: 8, timeoutSeconds: 60 },
  { name: QUEUE.webhookProcess, scope: "shop", source: "webhook", concurrency: 8, timeoutSeconds: 60 },
  { name: QUEUE.agentRun, scope: "shop", source: "outbox", concurrency: 4, timeoutSeconds: 300 },
  { name: QUEUE.stockExpire, scope: "platform", source: "schedule", concurrency: 1, timeoutSeconds: 120, cron: "* * * * *" },
  { name: QUEUE.stockDrift, scope: "platform", source: "schedule", concurrency: 1, timeoutSeconds: 1800, cron: "30 2 * * *" },
  { name: QUEUE.shopifyReconcile, scope: "platform", source: "schedule", concurrency: 1, timeoutSeconds: 600, cron: "50 3 * * *" },
  { name: QUEUE.googleSheetsSync, scope: "platform", source: "schedule", concurrency: 1, timeoutSeconds: 600, cron: "35 * * * *" },
  { name: QUEUE.woocommerceSync, scope: "platform", source: "schedule", concurrency: 1, timeoutSeconds: 600, cron: "20 * * * *" },
  { name: QUEUE.purgePayloads, scope: "platform", source: "schedule", concurrency: 1, timeoutSeconds: 300, cron: "15 3 * * *" },
  { name: QUEUE.purgeOutbox, scope: "platform", source: "schedule", concurrency: 1, timeoutSeconds: 300, cron: "20 3 * * *" },
  { name: QUEUE.purgeRequestKeys, scope: "platform", source: "schedule", concurrency: 1, timeoutSeconds: 120, cron: "25 3 * * *" },
  { name: QUEUE.rewrapCredentials, scope: "platform", source: "schedule", concurrency: 1, timeoutSeconds: 600, cron: "40 3 * * *" },
  { name: QUEUE.queueStats, scope: "platform", source: "schedule", concurrency: 1, timeoutSeconds: 60, cron: "*/5 * * * *" },
  { name: QUEUE.retention, scope: "platform", source: "schedule", concurrency: 1, timeoutSeconds: 1800, cron: "50 3 * * *" },
  { name: QUEUE.mediaDelete, scope: "platform", source: "schedule", concurrency: 1, timeoutSeconds: 600, cron: "*/10 * * * *" },
  { name: QUEUE.proposalSweep, scope: "platform", source: "schedule", concurrency: 1, timeoutSeconds: 300, cron: "*/5 * * * *" },
  { name: QUEUE.platformReports, scope: "platform", source: "schedule", concurrency: 1, timeoutSeconds: 1200, cron: "30 5 * * *" },
  { name: QUEUE.accountErase, scope: "platform", source: "schedule", concurrency: 1, timeoutSeconds: 600, cron: "*/15 * * * *" },
  { name: QUEUE.courierReliability, scope: "platform", source: "schedule", concurrency: 1, timeoutSeconds: 900, cron: "10 4 * * *" },
  { name: QUEUE.deliveryExceptions, scope: "platform", source: "schedule", concurrency: 1, timeoutSeconds: 900, cron: "25 * * * *" },
  { name: QUEUE.platformPromptEval, scope: "platform", source: "schedule", concurrency: 1, timeoutSeconds: 600, cron: "* * * * *" },
  { name: QUEUE.healthAlert, scope: "platform", source: "schedule", concurrency: 1, timeoutSeconds: 120, cron: "*/5 * * * *" },
];

export const queueDef = (name: string): QueueDef | undefined => QUEUES.find((q) => q.name === name);

/** The outbox event type that has its own queue (everything else goes to outbox.deliver). */
export const AGENT_RUN_EVENT_TYPE = "agent.run";

/** Extra seconds the row lease lasts beyond the job timeout, so pg-boss gives up on a hung job BEFORE the row can be leased again. */
export const LEASE_MARGIN_SECONDS = 60;
export const leaseSecondsFor = (def: QueueDef): number => def.timeoutSeconds + LEASE_MARGIN_SECONDS;

/** Largest attempts any row policy may use; the claim function is called with this as its maximum. */
export const CLAIM_MAX_ATTEMPTS = 10;

/** The data of a job that runs one row. Strict: an unknown key is a bug, not something to ignore. */
export const rowJobDataSchema = z.object({ eventId: z.string().uuid(), shopId: z.string().uuid() }).strict();
export type RowJobData = z.infer<typeof rowJobDataSchema>;

export const scheduledJobDataSchema = z.object({}).strict();

/**
 * The data of an outbox event payload: a flat object of short values (ids, small flags, counts). A longer text or a nested object
 * is refused, which keeps message text and contact details out of the outbox (and out of the logs, the backups and the pgboss tables).
 */
export const outboxPayloadSchema = z.record(
  z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/),
  z.union([z.string().max(100), z.number().finite(), z.boolean(), z.null()]),
);
