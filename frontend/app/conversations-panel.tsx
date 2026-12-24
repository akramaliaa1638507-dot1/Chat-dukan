"use client";

import {
  CONVERSATION_STATUSES,
  AI_MODES,
  conversationTitle,
  failedReasonText,
  needsTemplate,
  newIdempotencyKey,
  renderTemplate,
  replyToRequest,
  templateToRequest,
} from "@chatdukan/shared";
import type {
  AiMode,
  ConversationStatus,
  ConversationSummary,
  Message,
  ShopMembership,
  WhatsAppTemplate,
} from "@chatdukan/shared";
import {
  useActiveShop,
  useApprovedWhatsAppTemplates,
  useConversation,
  useConversationMessages,
  useAiNotes,
  useConversations,
  useFollowups,
  useMarkFollowupDone,
  useMarkRead,
  useSendMessage,
  useSendWhatsAppTemplate,
  useUpdateConversation,
} from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { MessageMedia } from "./message-media";

const input = "rounded border border-slate-300 px-2 py-1";
const button = "self-start rounded bg-slate-900 px-3 py-1 text-white disabled:opacity-50";
const plainButton = "self-start rounded border border-slate-300 px-3 py-1 disabled:opacity-50";
const PAGE = 30;

/**
 * The unified inbox (phase 19B) for people with conversations.read. Replying and changing status or AI mode need messages.send;
 * the server decides, hiding a control is a convenience. Customer text is untrusted: it is rendered as plain text only (React
 * escapes it; there is no raw HTML anywhere in this file, a guard test checks that).
 * A link from the customers screen arrives as #<conversation id>.
 */
export function ConversationsPanel() {
  const { activeShop } = useActiveShop();
  if (
    !activeShop ||
    activeShop.status === "onboarding" ||
    !activeShop.permissions.includes("conversations.read")
  )
    return null;
  return <Inbox shop={activeShop} canReply={activeShop.permissions.includes("messages.send")} />;
}

function Inbox({ shop, canReply }: { shop: ShopMembership; canReply: boolean }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [offset, setOffset] = useState(0);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<ConversationStatus | "">("");
  const [unread, setUnread] = useState(false);
  const [unassigned, setUnassigned] = useState(false);
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();

  // A link from the customers screen: /dashboard/conversations#<id>. Read after the first paint so server and browser agree.
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (id) setOpenId(id);
  }, []);

  const list = useConversations(shop.id, {
    limit: PAGE,
    offset,
    ...(search.trim() ? { q: search.trim() } : {}),
    ...(status ? { status } : {}),
    ...(unread ? { unread: true } : {}),
    ...(unassigned ? { unassigned: true } : {}),
  });

  if (openId) {
    return (
      <Thread
        shop={shop}
        conversationId={openId}
        canReply={canReply}
        onBack={() => {
          window.history.replaceState(null, "", window.location.pathname);
          setOpenId(null);
        }}
      />
    );
  }

  const filtered = search.trim() !== "" || status !== "" || unread || unassigned;
  const reset = () => setOffset(0);
  return (
    <section className="mt-6 flex flex-col gap-3 text-sm">
      <h2 className="text-lg font-semibold">{t("conversations.title")}</h2>
      <div className="flex flex-wrap items-center gap-3">
        <input
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            reset();
          }}
          placeholder={t("conversations.search")}
          aria-label={t("conversations.search")}
          className={`${input} min-w-0 flex-1`}
        />
        <select
          value={status}
          onChange={(e) => {
            setStatus(e.target.value as ConversationStatus | "");
            reset();
          }}
          aria-label={t("conversations.status.title")}
          className={input}
        >
          <option value="">{t("conversations.status.title")}</option>
          {CONVERSATION_STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`conversations.status.${s}`)}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={unread}
            onChange={(e) => {
              setUnread(e.target.checked);
              reset();
            }}
          />
          {t("conversations.unreadOnly")}
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={unassigned}
            onChange={(e) => {
              setUnassigned(e.target.checked);
              reset();
            }}
          />
          {t("conversations.unassignedOnly")}
        </label>
      </div>
      {list.isPending && <p>{t("conversations.loading")}</p>}
      {list.isError && (
        <p role="alert" className="text-red-700">
          {errorMessage(list.error)}
        </p>
      )}
      {list.data && list.data.conversations.length === 0 && (
        <p className="text-slate-600">
          {t(filtered ? "conversations.emptyFiltered" : "conversations.empty")}
        </p>
      )}
      <ul className="flex flex-col divide-y divide-slate-200 rounded border border-slate-200">
        {list.data?.conversations.map((c) => (
          <li key={c.id}>
            <button
              type="button"
              onClick={() => setOpenId(c.id)}
              className="flex w-full flex-col gap-1 p-3 text-start"
            >
              <span className="flex items-center justify-between gap-3">
                <span className={c.unread_count > 0 ? "font-semibold" : "font-medium"}>
                  {conversationTitle(c, t("conversations.unknownCustomer"))}
                </span>
                {c.unread_count > 0 && (
                  <span className="rounded-full bg-slate-900 px-2 text-xs text-white">
                    {t("conversations.unread", { count: c.unread_count })}
                  </span>
                )}
              </span>
              <span className="truncate text-slate-600">{previewText(c, t)}</span>
              <span className="text-xs text-slate-500">
                {c.status === "pending_merchant" && c.ai_mode === "human" && (
                  <span className="me-2 rounded-full bg-amber-100 px-2 text-amber-900">
                    {t("conversations.status.pending_merchant")}
                  </span>
                )}
                {channelName(c.channel_key, t)} · {t(`conversations.status.${c.status}`)}
                {c.last_message_at ? ` · ${new Date(c.last_message_at).toLocaleString()}` : ""}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {list.data && list.data.total > list.data.limit && (
        <div className="flex gap-2">
          <button
            type="button"
            disabled={offset === 0}
            onClick={() => setOffset(Math.max(0, offset - PAGE))}
            className={plainButton}
          >
            ‹
          </button>
          <button
            type="button"
            disabled={offset + PAGE >= list.data.total}
            onClick={() => setOffset(offset + PAGE)}
            className={plainButton}
          >
            ›
          </button>
        </div>
      )}
    </section>
  );
}

type T = ReturnType<typeof useTranslation>["t"];

function channelName(key: string, t: T): string {
  const known = t(`conversations.channel.${key}`);
  // An unknown channel key comes back as the key path itself: show the plain key then.
  return known.startsWith("conversations.channel.") ? key : known;
}

function previewText(c: ConversationSummary, t: T): string {
  const last = c.last_message;
  if (!last) return t("conversations.noMessages");
  if (last.preview) return last.preview;
  // No text: a file. Its kind is the content type (a template or plain text without text has nothing to show).
  return last.content_type === "template" || last.content_type === "text"
    ? t("conversations.noText")
    : t(`conversations.media.${last.content_type}`);
}

function Thread({
  shop,
  conversationId,
  canReply,
  onBack,
}: {
  shop: ShopMembership;
  conversationId: string;
  canReply: boolean;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const conversation = useConversation(shop.id, conversationId);
  const markRead = useMarkRead(shop.id);
  const update = useUpdateConversation(shop.id, conversationId);
  const unread = conversation.data?.unread_count ?? 0;
  const markedFor = useRef<number>(-1);

  // Opening a thread with new messages reads them. Once per count, so a failing request cannot loop.
  useEffect(() => {
    if (unread > 0 && markedFor.current !== unread) {
      markedFor.current = unread;
      markRead.mutate(conversationId);
    }
  }, [unread, conversationId, markRead]);

  if (conversation.isPending) return <p className="mt-6 text-sm">{t("conversations.loading")}</p>;
  if (conversation.isError) {
    return (
      <section className="mt-6 flex flex-col gap-3 text-sm">
        <button type="button" onClick={onBack} className={plainButton}>
          {t("conversations.back")}
        </button>
        <p role="alert" className="text-red-700">
          {errorMessage(conversation.error)}
        </p>
      </section>
    );
  }
  const c = conversation.data;
  return (
    <section className="mt-6 flex max-w-2xl flex-col gap-4 text-sm">
      <button type="button" onClick={onBack} className={plainButton}>
        {t("conversations.back")}
      </button>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">
          {conversationTitle(c, t("conversations.unknownCustomer"))}
        </h2>
        <Link href={`/dashboard/customers#${c.customer_id}`} className="underline">
          {t("conversations.viewCustomer")}
        </Link>
      </div>
      <p className="text-slate-600">{channelName(c.channel_key, t)}</p>

      {c.status === "pending_merchant" && c.ai_mode === "human" && (
        <HandoffBanner
          shop={shop}
          conversationId={conversationId}
          canReply={canReply}
          busy={update.isPending}
          onResume={() => update.mutate({ status: "open", ai_mode: "on" })}
        />
      )}

      {canReply && (
        <div className="grid gap-3 rounded border border-slate-200 p-3 sm:grid-cols-3">
          <label className="flex flex-col gap-1">
            {t("conversations.status.title")}
            <select
              value={c.status}
              onChange={(e) => update.mutate({ status: e.target.value as ConversationStatus })}
              disabled={update.isPending}
              className={input}
            >
              {CONVERSATION_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(`conversations.status.${s}`)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            {t("conversations.aiMode.title")}
            <select
              value={c.ai_mode}
              onChange={(e) => update.mutate({ ai_mode: e.target.value as AiMode })}
              disabled={update.isPending}
              className={input}
            >
              {AI_MODES.map((m) => (
                <option key={m} value={m}>
                  {t(`conversations.aiMode.${m}`)}
                </option>
              ))}
            </select>
          </label>
          <div className="flex flex-col gap-1">
            <span>{t("conversations.assign.title")}</span>
            <span className="text-slate-600">
              {t(
                c.assigned_membership_id
                  ? "conversations.assign.other"
                  : "conversations.assign.unassigned",
              )}
            </span>
            {c.assigned_membership_id === null ? (
              <button
                type="button"
                disabled={update.isPending}
                onClick={() => update.mutate({ assigned_membership_id: "me" })}
                className={plainButton}
              >
                {t("conversations.assign.takeIt")}
              </button>
            ) : (
              <button
                type="button"
                disabled={update.isPending}
                onClick={() => update.mutate({ assigned_membership_id: null })}
                className={plainButton}
              >
                {t("conversations.assign.giveBack")}
              </button>
            )}
          </div>
          <p className="text-xs text-slate-500 sm:col-span-3">{t("conversations.aiHint")}</p>
          {update.isError && (
            <p role="alert" className="text-red-700 sm:col-span-3">
              {errorMessage(update.error)}
            </p>
          )}
        </div>
      )}

      <div className="flex flex-col gap-2">
        <MessageChunk shop={shop} conversationId={conversationId} before={undefined} />
      </div>

      <FollowupTasks shop={shop} conversationId={conversationId} canAct={canReply} />

      <AssistantNotes shop={shop} conversationId={conversationId} />

      {canReply &&
        (needsTemplate(c.channel_key, c.last_inbound_at) ? (
          <TemplatePicker shop={shop} conversationId={conversationId} />
        ) : (
          <Composer shop={shop} conversationId={conversationId} />
        ))}
    </section>
  );
}

/** One page of messages. Older pages are opened one at a time with a button and sit ABOVE this one. */
function MessageChunk({
  shop,
  conversationId,
  before,
}: {
  shop: ShopMembership;
  conversationId: string;
  before: string | undefined;
}) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const [showOlder, setShowOlder] = useState(false);
  const page = useConversationMessages(shop.id, conversationId, {
    limit: PAGE,
    ...(before ? { before } : {}),
  });

  if (page.isPending) return <p>{t("conversations.loadingMessages")}</p>;
  if (page.isError) {
    return (
      <p role="alert" className="text-red-700">
        {errorMessage(page.error)}
      </p>
    );
  }
  const next = page.data.next_before;
  // The server sends newest first; a thread reads oldest first.
  const ordered = [...page.data.messages].reverse();
  return (
    <>
      {next && !showOlder && (
        <button type="button" onClick={() => setShowOlder(true)} className={plainButton}>
          {t("conversations.olderMessages")}
        </button>
      )}
      {next && showOlder && (
        <MessageChunk shop={shop} conversationId={conversationId} before={next} />
      )}
      {before === undefined && ordered.length === 0 && (
        <p className="text-slate-600">{t("conversations.noMessages")}</p>
      )}
      {ordered.map((m) => (
        <Bubble key={m.id} m={m} shopId={shop.id} conversationId={conversationId} />
      ))}
    </>
  );
}

function Bubble({
  m,
  shopId,
  conversationId,
}: {
  m: Message;
  shopId: string;
  conversationId: string;
}) {
  const { t } = useTranslation();
  const mine = m.direction === "out";
  const failed = mine && m.delivery_status === "failed" ? failedReasonText(m.failed_reason) : null;
  return (
    <div
      className={`flex max-w-[85%] flex-col gap-1 rounded border p-2 ${mine ? "self-end border-slate-300 bg-slate-100" : "self-start border-slate-200"}`}
    >
      <span className="text-xs text-slate-500">{t(`conversations.sender.${m.sender_type}`)}</span>
      {m.text !== null && <span className="whitespace-pre-wrap break-words">{m.text}</span>}
      {m.media && (
        <span className="text-slate-700">{t(`conversations.media.${m.media.kind}`)}</span>
      )}
      {m.media?.kind === "audio" &&
        (m.media.transcript ? (
          <span className="whitespace-pre-wrap break-words text-slate-700">
            {t("conversations.transcript")}: {m.media.transcript}
          </span>
        ) : (
          <span className="text-xs text-slate-500">{t("conversations.transcriptNone")}</span>
        ))}
      {m.media?.kind === "image" && m.media.analysis && (
        <span className="flex flex-col gap-1 rounded border border-slate-200 p-1 text-xs text-slate-700">
          <span>{t(`conversations.pictureHint.${m.media.analysis.kind}`)}</span>
          {m.media.analysis.summary !== "" && (
            <span className="whitespace-pre-wrap break-words">{m.media.analysis.summary}</span>
          )}
          {m.media.analysis.needs_merchant && (
            <span className="text-slate-500">{t("conversations.pictureHint.needsYou")}</span>
          )}
        </span>
      )}
      {m.media && <MessageMedia shopId={shopId} conversationId={conversationId} message={m} />}
      {m.text === null && !m.media && (
        <span className="text-slate-500">{t("conversations.noText")}</span>
      )}
      <span className="text-xs text-slate-500">
        {new Date(m.created_at).toLocaleString()}
        {mine ? ` · ${t(`conversations.delivery.${m.delivery_status}`)}` : ""}
      </span>
      {failed && <span className="text-xs text-red-700">{t(failed.key, failed.values)}</span>}
      {m.throttled && (
        <span className="text-xs text-amber-700">{t("conversations.throttled")}</span>
      )}
    </div>
  );
}

function Composer({ shop, conversationId }: { shop: ShopMembership; conversationId: string }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const send = useSendMessage(shop.id, conversationId);
  const [text, setText] = useState("");
  // One key per press of Send: a double tap, or a retry after a lost answer, sends the SAME key and stores one message.
  const [key, setKey] = useState<string>(() => newIdempotencyKey());
  const [fieldError, setFieldError] = useState(false);
  const [done, setDone] = useState<"saved" | "repeated" | null>(null);

  function submit() {
    setDone(null);
    const r = replyToRequest(text, key);
    if (!r.ok) {
      setFieldError(true);
      return;
    }
    setFieldError(false);
    send.mutate(r.value, {
      onSuccess: (res) => {
        setDone(res.replayed ? "repeated" : "saved");
        setText("");
        setKey(newIdempotencyKey());
      },
    });
  }

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <label className="flex flex-col gap-1">
        {t("conversations.reply")}
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t("conversations.replyPlaceholder")}
          rows={3}
          maxLength={4096}
          aria-invalid={fieldError}
          className={input}
        />
      </label>
      <p className="text-xs text-slate-500">{t("conversations.queuedNote")}</p>
      {fieldError && (
        <p role="alert" className="text-red-700">
          {t("errors.validation_error")}
        </p>
      )}
      {send.isError && (
        <p role="alert" className="text-red-700">
          {errorMessage(send.error)}
        </p>
      )}
      {done && (
        <p role="status">{t(done === "saved" ? "conversations.sent" : "conversations.repeated")}</p>
      )}
      <button type="submit" disabled={send.isPending} className={button}>
        {send.isPending ? t("conversations.sending") : t("conversations.send")}
      </button>
    </form>
  );
}

/**
 * Shown instead of the text box when a WhatsApp conversation is outside the 24 hour window (phase 22E): only an approved template may be
 * sent then. The list is the approved templates of the shop (needs messages.send, not integrations.manage). One idempotency key per
 * press, kept on failure and renewed on success, like the text reply.
 */
function TemplatePicker({
  shop,
  conversationId,
}: {
  shop: ShopMembership;
  conversationId: string;
}) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const templates = useApprovedWhatsAppTemplates(shop.id, true);
  const send = useSendWhatsAppTemplate(shop.id, conversationId);
  const [chosenId, setChosenId] = useState("");
  const [values, setValues] = useState<string[]>([]);
  const [key, setKey] = useState<string>(() => newIdempotencyKey());
  const [badField, setBadField] = useState<string | null>(null);
  const [done, setDone] = useState<"saved" | "repeated" | null>(null);
  const list: WhatsAppTemplate[] = templates.data?.templates ?? [];
  const chosen = list.find((x) => x.id === chosenId) ?? null;

  function choose(id: string) {
    setChosenId(id);
    setValues([]);
    setBadField(null);
    setDone(null);
    setKey(newIdempotencyKey());
  }

  function submit() {
    setDone(null);
    const r = templateToRequest(chosen, values, key);
    if (!r.ok) {
      setBadField(r.field);
      return;
    }
    setBadField(null);
    send.mutate(r.value, {
      onSuccess: (res) => {
        setDone(res.replayed ? "repeated" : "saved");
        setValues([]);
        setChosenId("");
        setKey(newIdempotencyKey());
      },
    });
  }

  return (
    <form
      className="flex flex-col gap-2 rounded border border-amber-300 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <p className="font-semibold">{t("conversations.template.title")}</p>
      <p className="text-xs text-slate-600">{t("conversations.template.windowClosed")}</p>
      {templates.isPending && <p>{t("conversations.template.loading")}</p>}
      {templates.isError && (
        <p role="alert" className="text-red-700">
          {errorMessage(templates.error)}
        </p>
      )}
      {templates.data && list.length === 0 && (
        <p className="text-slate-600">{t("conversations.template.none")}</p>
      )}
      {list.length > 0 && (
        <label className="flex flex-col gap-1">
          {t("conversations.template.choose")}
          <select
            value={chosenId}
            onChange={(e) => choose(e.target.value)}
            aria-invalid={badField === "template"}
            className={input}
          >
            <option value="" />
            {list.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name} ({x.language_code})
              </option>
            ))}
          </select>
        </label>
      )}
      {chosen &&
        Array.from({ length: chosen.variables }, (_, i) => (
          <label key={i} className="flex flex-col gap-1">
            {t("conversations.template.value", { n: i + 1 })}
            <input
              value={values[i] ?? ""}
              maxLength={200}
              onChange={(e) =>
                setValues((prev) => Object.assign([...prev], { [i]: e.target.value }))
              }
              aria-invalid={badField === `param_${i}`}
              className={input}
            />
          </label>
        ))}
      {chosen && (
        <>
          <p className="text-xs text-slate-500">{t("conversations.template.preview")}</p>
          <p className="whitespace-pre-wrap break-words rounded bg-slate-50 p-2">
            {renderTemplate(chosen.body, values)}
          </p>
        </>
      )}
      {badField && (
        <p role="alert" className="text-red-700">
          {t("errors.validation_error")}
        </p>
      )}
      {send.isError && (
        <p role="alert" className="text-red-700">
          {errorMessage(send.error)}
        </p>
      )}
      {done && (
        <p role="status">
          {t(done === "saved" ? "conversations.template.saved" : "conversations.template.repeated")}
        </p>
      )}
      <button type="submit" disabled={send.isPending || !chosen} className={button}>
        {send.isPending ? t("conversations.template.sending") : t("conversations.template.send")}
      </button>
    </form>
  );
}

/** The notes the merchant assistant left on this conversation (phase 136). Read only; plain text only (a note is written by the model and may echo a customer, a guard test checks no raw HTML). */
function AssistantNotes({
  shop,
  conversationId,
}: {
  shop: ShopMembership;
  conversationId: string;
}) {
  const { t } = useTranslation();
  const notes = useAiNotes(shop.id, conversationId);
  const list = notes.data?.notes ?? [];
  return (
    <section aria-label={t("conversations.aiNotes.title")} className="flex flex-col gap-1">
      <h3 className="text-sm font-semibold">
        {t("conversations.aiNotes.title")}
        {notes.data ? ` (${list.length})` : ""}
      </h3>
      <p className="text-xs text-slate-600">{t("conversations.aiNotes.hint")}</p>
      {notes.isError && <p role="alert">{t("conversations.aiNotes.failed")}</p>}
      {notes.data && list.length === 0 && (
        <p className="text-sm text-slate-600">{t("conversations.aiNotes.empty")}</p>
      )}
      <ul className="flex flex-col">
        {list.map((n) => (
          <li key={n.id} className="border-t border-slate-200 py-2">
            <p className="whitespace-pre-wrap text-sm">{n.text}</p>
            <p className="text-xs text-slate-600">
              {t("conversations.aiNotes.by")} · {new Date(n.created_at).toLocaleString()}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The banner when the assistant asked for a person (phase 137): shown while the conversation waits for a person and the assistant is stopped, with the reason the assistant gave. A person turns the assistant back on. Plain text only. */
function HandoffBanner({
  shop,
  conversationId,
  canReply,
  onResume,
  busy,
}: {
  shop: ShopMembership;
  conversationId: string;
  canReply: boolean;
  onResume: () => void;
  busy: boolean;
}) {
  const { t } = useTranslation();
  const notes = useAiNotes(shop.id, conversationId);
  const handoff = notes.data?.notes.find((n) => n.kind === "handoff");
  if (!handoff) return null;
  return (
    <div
      role="status"
      className="flex flex-col gap-1 rounded border border-amber-300 bg-amber-50 p-3"
    >
      <p className="font-semibold">{t("conversations.handoff.title")}</p>
      <p className="whitespace-pre-wrap">{handoff.text}</p>
      <p className="text-xs text-slate-600">
        {new Date(handoff.created_at).toLocaleString()} · {t("conversations.handoff.stopped")}
      </p>
      {canReply && (
        <button type="button" disabled={busy} onClick={onResume} className={plainButton}>
          {t("conversations.handoff.resume")}
        </button>
      )}
    </div>
  );
}

/** The follow-up tasks the merchant assistant set on this conversation (phase 143). Open ones first, each with a "Mark done" button for a person who may act on the conversation; done ones struck through. Plain text only (a title is written by the model and may echo a customer, a guard test checks no raw HTML). */
function FollowupTasks({
  shop,
  conversationId,
  canAct,
}: {
  shop: ShopMembership;
  conversationId: string;
  canAct: boolean;
}) {
  const { t } = useTranslation();
  const tasks = useFollowups(shop.id, conversationId);
  const done = useMarkFollowupDone(shop.id);
  const list = tasks.data?.tasks ?? [];
  const openCount = list.filter((x) => x.status === "open").length;
  return (
    <section aria-label={t("conversations.followups.title")} className="flex flex-col gap-1">
      <h3 className="text-sm font-semibold">
        {t("conversations.followups.title")}
        {tasks.data ? ` (${openCount} ${t("conversations.followups.open")})` : ""}
      </h3>
      <p className="text-xs text-slate-600">{t("conversations.followups.hint")}</p>
      {tasks.isError && <p role="alert">{t("conversations.followups.failed")}</p>}
      {done.isError && <p role="alert">{t("conversations.followups.doneFailed")}</p>}
      {tasks.data && openCount === 0 && (
        <p className="text-sm text-slate-600">{t("conversations.followups.empty")}</p>
      )}
      <ul className="flex flex-col">
        {list.map((x) => (
          <li key={x.id} className="border-t border-slate-200 py-2">
            <p className={x.status === "done" ? "text-sm text-slate-500 line-through" : "text-sm"}>
              {x.title}
            </p>
            <p className="text-xs text-slate-600">
              {x.status === "done" && x.done_at !== null
                ? `${t("conversations.followups.doneAt")} · ${new Date(x.done_at).toLocaleString()}`
                : `${x.due_at !== null ? `${t("conversations.followups.due")} ${new Date(x.due_at).toLocaleString()}` : t("conversations.followups.noDue")} · ${t("conversations.followups.by")}`}
            </p>
            {x.status === "open" && canAct && (
              <button
                type="button"
                disabled={done.isPending}
                onClick={() => done.mutate(x.id)}
                className={plainButton}
              >
                {t("conversations.followups.markDone")}
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
