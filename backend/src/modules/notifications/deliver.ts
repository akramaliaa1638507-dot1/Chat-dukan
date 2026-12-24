import { PermanentJobError, RetryLaterError } from "../../jobs/errors.js";
import type { OutboxHandler } from "../../jobs/registry.js";
import { DELIVER_NOTIFICATION_EVENT } from "./events.js";
import { DeliveryError } from "./providers.js";
import type { EmailSender, PushSender } from "./providers.js";
import type { DeliveryRecord, DeliveryRepo } from "./delivery-repo.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** At most one email every 15 minutes and one push every minute to the same person (a busy shop must not flood an inbox). */
export const DELIVERY_COOLDOWN_SECONDS = { email: 900, push: 60 } as const;

/**
 * The words sent outside the app (phase 23-3). They name no customer and quote nothing: the person opens the app to read. Both languages
 * in one text, because the person's language is not known on the server (brief item 250). Only a customer message and a hand-over are sent.
 */
export const MESSAGE_ALERT = {
  subject: "New customer message | نیا گاہک پیغام",
  text: "A customer wrote to your shop. Open the app to read and reply.\n\nایک گاہک نے آپ کی دکان کو لکھا ہے۔ پڑھنے اور جواب دینے کے لیے ایپ کھولیں۔",
  pushTitle: "New customer message | نیا گاہک پیغام",
  pushBody: "Open the app to reply | جواب کے لیے ایپ کھولیں",
} as const;

type Planned =
  | { kind: "email"; membershipId: string; to: string }
  | { kind: "push"; membershipId: string; tokens: string[] };

/** Phase 28B-3b: a customer the AI could not answer. Same rules: no customer named, nothing quoted, both languages. */
export const HANDOVER_ALERT = {
  subject: "A customer needs you | ایک گاہک کو آپ کی ضرورت ہے",
  text: "The assistant could not answer a customer and handed the chat to you. Open the app to reply.\n\nاسسٹنٹ ایک گاہک کو جواب نہیں دے سکا اور بات چیت آپ کو سونپ دی ہے۔ جواب دینے کے لیے ایپ کھولیں۔",
  pushTitle: "A customer needs you | ایک گاہک کو آپ کی ضرورت ہے",
  pushBody: "Open the app to reply | جواب کے لیے ایپ کھولیں",
} as const;

/**
 * Sends one stored notification outside the app. Steps, as in the WhatsApp sender (no outside call inside a transaction):
 *  1. read (transaction): the notification, the recipients, who was already decided (a repeated job sends nothing twice), and the quiet time;
 *     a person inside the quiet time gets a `skipped` row (reason "cooldown");
 *  2. send, one recipient and channel at a time, outside any transaction. A refusal (4xx) is a final `failed` row. "Unavailable" is not recorded:
 *     the event is tried again and only the people still undecided get a send;
 *  3. write (transaction): the rows, and tokens Expo says are dead are switched off.
 * A channel whose provider is not set up (no email service) is left alone: no row, nothing sent. Known gap, as for WhatsApp: a crash between
 * step 2 and step 3 sends again on the retry.
 */
export function createDeliverHandler(deps: {
  repo: DeliveryRepo;
  email: EmailSender | null;
  push: PushSender;
  cooldown?: { email: number; push: number };
}): OutboxHandler {
  const { repo, email, push } = deps;
  const cooldown = deps.cooldown ?? DELIVERY_COOLDOWN_SECONDS;

  return async (ctx) => {
    const notificationId = ctx.event.payload["notificationId"];
    if (typeof notificationId !== "string" || !UUID.test(notificationId))
      throw new PermanentJobError("notification delivery event without a valid id");

    const plan = await ctx.inTx(async (q) => {
      const n = await repo.notification(q, ctx.shopId, notificationId);
      if (!n || (n.kind !== "message_received" && n.kind !== "handover"))
        return { records: [] as DeliveryRecord[], sends: [] as Planned[], kind: null };
      const kind = n.kind;
      const decided = await repo.decided(q, ctx.shopId, notificationId);
      const records: DeliveryRecord[] = [];
      const sends: Planned[] = [];
      for (const r of await repo.recipients(q, ctx.shopId)) {
        const skip = (channel: "email" | "push"): DeliveryRecord => ({
          notificationId,
          membershipId: r.membership_id,
          channel,
          status: "skipped",
          reason: "cooldown",
        });
        if (email && r.email_enabled && r.email && !decided.has(`${r.membership_id}:email`)) {
          if (
            await repo.sentRecently(q, ctx.shopId, r.membership_id, "email", cooldown.email, kind)
          )
            records.push(skip("email"));
          else sends.push({ kind: "email", membershipId: r.membership_id, to: r.email });
        }
        if (r.push_enabled && !decided.has(`${r.membership_id}:push`)) {
          const tokens = await repo.pushTokens(q, ctx.shopId, r.membership_id);
          if (tokens.length > 0) {
            if (
              await repo.sentRecently(q, ctx.shopId, r.membership_id, "push", cooldown.push, kind)
            )
              records.push(skip("push"));
            else sends.push({ kind: "push", membershipId: r.membership_id, tokens });
          }
        }
      }
      return { records, sends, kind };
    });
    // The words depend on the kind. A cooldown is per kind too: the message alert that went out a second earlier must not hold back the hand-over alert.
    const alert = plan.kind === "handover" ? HANDOVER_ALERT : MESSAGE_ALERT;

    const done: DeliveryRecord[] = [...plan.records];
    const dead: { membershipId: string; token: string }[] = [];
    let transient = false;
    for (const s of plan.sends) {
      const rec = (status: "sent" | "failed", reason: string | null): DeliveryRecord => ({
        notificationId,
        membershipId: s.membershipId,
        channel: s.kind,
        status,
        reason,
      });
      try {
        if (s.kind === "email") {
          await email?.send(s.to, { subject: alert.subject, text: alert.text });
        } else {
          const out = await push.send(s.tokens, {
            title: alert.pushTitle,
            body: alert.pushBody,
            data: { notificationId },
          });
          for (const token of out.invalidTokens) dead.push({ membershipId: s.membershipId, token });
        }
        done.push(rec("sent", null));
      } catch (err) {
        if (!(err instanceof DeliveryError)) throw err;
        if (err.kind === "rejected") done.push(rec("failed", `rejected_${err.status ?? 0}`));
        else transient = true;
        ctx.logger.warn(
          { channel: s.kind, kind: err.kind, status: err.status },
          "a notification could not be sent",
        );
      }
    }

    if (done.length > 0 || dead.length > 0) {
      await ctx.inTx(async (q) => {
        for (const r of done) await repo.record(q, ctx.shopId, r);
        for (const d of dead) await repo.disableToken(q, ctx.shopId, d.membershipId, d.token);
      });
    }
    if (transient) throw new RetryLaterError("a notification provider was unavailable");
  };
}

export { DELIVER_NOTIFICATION_EVENT };
