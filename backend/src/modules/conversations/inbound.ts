import { createHash } from "node:crypto";
import type { MessageContentType } from "@chatdukan/shared";
import { CONVERSATION_LIMITS, MESSAGE_CONTENT_TYPES } from "@chatdukan/shared";
import type { Queryable, TxRunner } from "../../db/pool.js";
import { principalKey } from "../../ratelimit/keys.js";
import type { Policy } from "../../ratelimit/limiter.js";
import { DuplicatePhoneError } from "../customers/repo.js";
import type { CustomersRepo } from "../customers/repo.js";
import {
  DuplicateConversationError,
  DuplicateIdentityError,
  DuplicateMessageError,
} from "./repo.js";
import type { ConversationsRepo } from "./repo.js";

/** What a channel adapter (phases 21 and 22) hands over for ONE incoming message. The adapter has already verified the sender. */
export interface InboundInput {
  /** The adapter's key, for example "whatsapp" or "web_chat". */
  channelKey: string;
  /** The channel's own id for the person, already normalized (WhatsApp: the number without the plus). */
  externalId: string;
  /** The channel's own id of the message. Required: it makes a provider retry harmless. */
  externalMessageId: string;
  contentType: MessageContentType;
  text?: string;
  media?: {
    kind: "image" | "audio" | "video" | "document" | "sticker";
    mime: string;
    sizeBytes: number;
    sha256?: string;
    storagePath: string;
    transcript?: string;
  };
  /** The name shown on the channel. Used as the customer's name when the customer is new. */
  handle?: string;
  /** E.164, only when the channel really proves it (WhatsApp, SMS). Lets a new identity join a customer the merchant typed in. */
  phone?: string;
  languageCode?: string;
  /** The connected account that received it (which shop number). */
  integrationAccountId?: string;
  /** The inbox event this message came from. It is linked to the customer in the same transaction (brief item 142). */
  webhookEventId?: string;
}

export type InboundResult =
  | { status: "dropped"; reason: "rate_limited" }
  | {
      status: "stored" | "duplicate";
      customerId: string;
      conversationId: string;
      messageId: string;
      newCustomer: boolean;
      newConversation: boolean;
      /** Over the soft per customer limit: stored, but must not start the AI. */
      throttled: boolean;
      /** True only when the caller may now ask for an AI run: stored, not throttled and the conversation has the AI on. */
      aiAllowed: boolean;
    };

export class InboundError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "InboundError";
  }
}

export interface InboundLimiter {
  check(policy: Policy, key: string): Promise<{ allowed: boolean }>;
}

/** Called inside the transaction of a STORED message (not a duplicate). Used for follow-up work that must exist if and only if the message does (phase 23-1). Since phase 28B-2 the event also says whether the AI may answer (`aiAllowed`). */
export type AfterStore = (
  q: Queryable,
  e: {
    shopId: string;
    customerId: string;
    conversationId: string;
    messageId: string;
    throttled: boolean;
    aiAllowed: boolean;
  },
) => Promise<void>;

export interface InboundService {
  recordInbound(shopId: string, input: InboundInput): Promise<InboundResult>;
}

const CHANNEL_KEY = /^[a-z][a-z0-9_]{1,31}$/;
const E164 = /^\+[1-9][0-9]{7,14}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_ATTEMPTS = 3;

/** PostgreSQL text cannot hold a NUL character: one in a customer's text would fail the insert forever. Other control characters are dropped too. */
export function cleanText(input: string): string {
  // eslint-disable-next-line no-control-regex
  const controlChars = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
  return input.replace(controlChars, "").slice(0, CONVERSATION_LIMITS.maxTextLength);
}

function validate(i: InboundInput): void {
  const bad = (m: string) => new InboundError("invalid_inbound", m);
  if (!CHANNEL_KEY.test(i.channelKey)) throw bad("channelKey");
  if (i.externalId.length < 1 || i.externalId.length > 200) throw bad("externalId");
  if (i.externalMessageId.length < 1 || i.externalMessageId.length > 200)
    throw bad("externalMessageId");
  if (!(MESSAGE_CONTENT_TYPES as readonly string[]).includes(i.contentType))
    throw bad("contentType");
  if (i.phone !== undefined && !E164.test(i.phone)) throw bad("phone");
  if (i.webhookEventId !== undefined && !UUID.test(i.webhookEventId)) throw bad("webhookEventId");
  if (i.integrationAccountId !== undefined && !UUID.test(i.integrationAccountId))
    throw bad("integrationAccountId");
  const hasText = i.text !== undefined && cleanText(i.text).trim().length > 0;
  if (!hasText && !i.media) throw bad("a message needs text or media");
  if (i.media && (i.media.sizeBytes < 0 || i.media.sizeBytes > 104_857_600))
    throw bad("media size");
}

/** One key per person and channel. A hash, so the number or handle never sits in the limiter store. */
export function inboundLimitKey(shopId: string, channelKey: string, externalId: string): string {
  return principalKey(
    "customer",
    createHash("sha256")
      .update(`${shopId}\u0000${channelKey}\u0000${externalId}`)
      .digest("hex")
      .slice(0, 32),
  );
}

const isRace = (err: unknown): boolean =>
  err instanceof DuplicateIdentityError ||
  err instanceof DuplicateConversationError ||
  err instanceof DuplicateMessageError ||
  err instanceof DuplicatePhoneError;

/**
 * The one door for an incoming customer message (docs/02 section 37). It runs as a job (no signed-in person) in the transaction of the
 * shop, so row level security applies. Nothing here calls an outside service. Steps, all in ONE transaction:
 *   1. the identity (channel + the channel's id) is found, or a customer and an identity are created (a known phone number joins the
 *      customer that already has it);
 *   2. the one conversation of that identity is found or created;
 *   3. a message with an external id already stored is a duplicate and changes nothing;
 *   4. the message (and its media row) is stored; the trigger of migration 17 moves the inbox order, the unread count and re-opens a closed thread;
 *   5. the provider event, if given, is linked to the customer.
 * Limits come first and cost no database work: over the hard limit nothing is stored; over the soft limit the message is stored
 * but `aiAllowed` is false. Two requests that race for the same new identity or message make one of them fail on a unique
 * index: the transaction is repeated, the second run finds the rows the first one wrote.
 * It starts no AI run itself. Since phase 28B-2 the `afterStore` hook of the process writes the outbox event `ai.customer_turn` when `aiAllowed` (modules/ai/pipeline/hook.ts); the agent runtime of phase 33A will take over that job.
 */
export function createInboundService(deps: {
  tx: TxRunner;
  conversations: ConversationsRepo;
  customers: CustomersRepo;
  limiter: InboundLimiter;
  policies: { soft: Policy; hard: Policy };
  afterStore?: AfterStore;
}): InboundService {
  const { tx, conversations, customers, limiter, policies, afterStore } = deps;

  async function run(
    q: Queryable,
    shopId: string,
    input: InboundInput,
    throttled: boolean,
  ): Promise<InboundResult> {
    const handle = input.handle ? input.handle.trim().slice(0, 120) || null : null;
    let newCustomer = false;
    let identity = await conversations.findIdentity(q, shopId, input.channelKey, input.externalId);
    if (!identity) {
      let customerId: string | null = null;
      if (input.phone)
        customerId = (await customers.findByPhone(q, shopId, input.phone))?.id ?? null;
      if (!customerId) {
        const created = await customers.insert(q, shopId, {
          displayName: handle,
          phone: input.phone ?? null,
          email: null,
          languageCode: input.languageCode ?? null,
          source: "channel",
          createdBy: null,
        });
        customerId = created.id;
        newCustomer = true;
      }
      identity = await conversations.insertIdentity(
        q,
        shopId,
        customerId,
        input.channelKey,
        input.externalId,
        handle,
      );
    } else if (handle) {
      await conversations.updateIdentityHandle(q, shopId, identity.id, handle);
    }

    let conversationId = await conversations.findConversationIdByIdentity(q, shopId, identity.id);
    let newConversation = false;
    if (!conversationId) {
      conversationId = await conversations.insertConversation(q, shopId, {
        customerId: identity.customer_id,
        identityId: identity.id,
        channelKey: input.channelKey,
        integrationAccountId: input.integrationAccountId ?? null,
        languageCode: input.languageCode ?? null,
      });
      newConversation = true;
    } else if (input.integrationAccountId !== undefined || input.languageCode !== undefined) {
      await conversations.update(q, shopId, conversationId, {
        ...(input.integrationAccountId !== undefined
          ? { integrationAccountId: input.integrationAccountId }
          : {}),
        ...(input.languageCode !== undefined ? { languageCode: input.languageCode } : {}),
      });
    }

    const link = async () => {
      if (
        input.webhookEventId !== undefined &&
        !(await conversations.linkWebhookEvent(q, input.webhookEventId, identity.customer_id))
      ) {
        // The event is not this shop's, or it already names another customer: a bug in the caller. Roll everything back.
        throw new InboundError(
          "webhook_event_not_linkable",
          "The provider event could not be linked to the customer",
        );
      }
    };

    const earlier = await conversations.findMessageByExternalId(
      q,
      shopId,
      conversationId,
      input.externalMessageId,
    );
    if (earlier) {
      await link();
      return {
        status: "duplicate",
        customerId: identity.customer_id,
        conversationId,
        messageId: earlier.id,
        newCustomer,
        newConversation,
        throttled: false,
        aiAllowed: false,
      };
    }

    const mediaId = input.media
      ? await conversations.insertMedia(q, shopId, {
          kind: input.media.kind,
          mime: input.media.mime,
          sizeBytes: input.media.sizeBytes,
          sha256: input.media.sha256 ?? null,
          storagePath: input.media.storagePath,
          transcript: input.media.transcript
            ? cleanText(input.media.transcript).slice(0, 8000)
            : null,
        })
      : null;
    const text =
      input.text !== undefined && cleanText(input.text).trim().length > 0
        ? cleanText(input.text)
        : null;
    const message = await conversations.insertMessage(q, shopId, {
      conversationId,
      direction: "in",
      senderType: "customer",
      senderMembershipId: null,
      externalMessageId: input.externalMessageId,
      clientKey: null,
      contentType: input.contentType,
      text,
      mediaId,
      languageCode: input.languageCode ?? null,
      deliveryStatus: "received",
      throttled,
    });
    await link();
    const conv = await conversations.get(q, shopId, conversationId);
    const aiAllowed = !throttled && conv?.ai_mode === "on";
    if (afterStore)
      await afterStore(q, {
        shopId,
        customerId: identity.customer_id,
        conversationId,
        messageId: message.id,
        throttled,
        aiAllowed,
      });
    return {
      status: "stored",
      customerId: identity.customer_id,
      conversationId,
      messageId: message.id,
      newCustomer,
      newConversation,
      throttled,
      aiAllowed,
    };
  }

  return {
    async recordInbound(shopId, input) {
      validate(input);
      const key = inboundLimitKey(shopId, input.channelKey, input.externalId);
      if (!(await limiter.check(policies.hard, key)).allowed)
        return { status: "dropped", reason: "rate_limited" };
      const throttled = !(await limiter.check(policies.soft, key)).allowed;
      for (let attempt = 1; ; attempt++) {
        try {
          return await tx.inJobTx(shopId, (q) => run(q, shopId, input, throttled));
        } catch (err) {
          if (!isRace(err) || attempt >= MAX_ATTEMPTS) throw err;
        }
      }
    },
  };
}
