import {
  AI_MODES,
  CONVERSATION_STATUSES,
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
import { useEffect, useRef, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { MessageMedia } from "./message-media";
import { Btn, Check, Choice, ErrorText, inputClass } from "./ui";

const PAGE = 30;

/**
 * The unified inbox on the phone (phase 19C), same rules and shared hooks as the web screen. Needs conversations.read; replying and
 * changing status or AI mode need messages.send (the server decides, hiding a control is a convenience). Customer text is untrusted:
 * it is shown as plain Text only, never as markup and never opened as a link (a guard test checks that).
 * The shell passes `initialId` when the customers screen sent the person here, and `onOpenCustomer` for the way back.
 */
export function ConversationsPanel({
  initialId,
  onOpenCustomer,
}: {
  initialId?: string | null;
  onOpenCustomer?: (customerId: string) => void;
}) {
  const { activeShop } = useActiveShop();
  if (
    !activeShop ||
    activeShop.status === "onboarding" ||
    !activeShop.permissions.includes("conversations.read")
  )
    return null;
  return (
    <Inbox
      shop={activeShop}
      canReply={activeShop.permissions.includes("messages.send")}
      initialId={initialId ?? null}
      onOpenCustomer={onOpenCustomer}
    />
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

function Inbox({
  shop,
  canReply,
  initialId,
  onOpenCustomer,
}: {
  shop: ShopMembership;
  canReply: boolean;
  initialId: string | null;
  onOpenCustomer: ((customerId: string) => void) | undefined;
}) {
  const [openId, setOpenId] = useState<string | null>(initialId);
  const [offset, setOffset] = useState(0);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<ConversationStatus | "">("");
  const [unread, setUnread] = useState(false);
  const [unassigned, setUnassigned] = useState(false);
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();

  const list = useConversations(shop.id, {
    limit: PAGE,
    offset,
    ...(search.trim() ? { q: search.trim() } : {}),
    ...(status ? { status } : {}),
    ...(unread ? { unread: true } : {}),
    ...(unassigned ? { unassigned: true } : {}),
  });

  if (openId)
    return (
      <Thread
        shop={shop}
        conversationId={openId}
        canReply={canReply}
        onOpenCustomer={onOpenCustomer}
        onBack={() => setOpenId(null)}
      />
    );

  const filtered = search.trim() !== "" || status !== "" || unread || unassigned;
  const reset = () => setOffset(0);
  return (
    <View className="gap-3">
      <Text className="text-lg font-semibold text-slate-900">{t("conversations.title")}</Text>
      <TextInput
        value={search}
        onChangeText={(v) => {
          setSearch(v);
          reset();
        }}
        placeholder={t("conversations.search")}
        accessibilityLabel={t("conversations.search")}
        className={inputClass}
      />
      <Choice
        value={status}
        onChange={(v) => {
          setStatus(v as ConversationStatus | "");
          reset();
        }}
        options={[
          { value: "", label: t("conversations.status.title") },
          ...CONVERSATION_STATUSES.map((s) => ({
            value: s,
            label: t(`conversations.status.${s}`),
          })),
        ]}
      />
      <Check
        label={t("conversations.unreadOnly")}
        checked={unread}
        onChange={(v) => {
          setUnread(v);
          reset();
        }}
      />
      <Check
        label={t("conversations.unassignedOnly")}
        checked={unassigned}
        onChange={(v) => {
          setUnassigned(v);
          reset();
        }}
      />
      {list.isPending && (
        <Text className="text-sm text-slate-700">{t("conversations.loading")}</Text>
      )}
      {list.isError && <ErrorText>{errorMessage(list.error)}</ErrorText>}
      {list.data && list.data.conversations.length === 0 && (
        <Text className="text-sm text-slate-600">
          {t(filtered ? "conversations.emptyFiltered" : "conversations.empty")}
        </Text>
      )}
      <View className="rounded border border-slate-200">
        {list.data?.conversations.map((c) => (
          <Pressable
            key={c.id}
            accessibilityRole="button"
            onPress={() => setOpenId(c.id)}
            className="gap-1 border-b border-slate-200 p-3"
          >
            <View className="flex-row items-center justify-between gap-3">
              <Text
                className={`flex-1 text-sm text-slate-900 ${c.unread_count > 0 ? "font-semibold" : "font-medium"}`}
                numberOfLines={1}
              >
                {conversationTitle(c, t("conversations.unknownCustomer"))}
              </Text>
              {c.unread_count > 0 && (
                <Text className="rounded-full bg-slate-900 px-2 text-xs text-white">
                  {t("conversations.unread", { count: c.unread_count })}
                </Text>
              )}
            </View>
            <Text className="text-sm text-slate-600" numberOfLines={1}>
              {previewText(c, t)}
            </Text>
            {c.status === "pending_merchant" && c.ai_mode === "human" && (
              <Text className="self-start rounded-full bg-amber-100 px-2 text-xs text-amber-900">
                {t("conversations.status.pending_merchant")}
              </Text>
            )}
            <Text className="text-xs text-slate-500">
              {channelName(c.channel_key, t)} · {t(`conversations.status.${c.status}`)}
              {c.last_message_at ? ` · ${new Date(c.last_message_at).toLocaleString()}` : ""}
            </Text>
          </Pressable>
        ))}
      </View>
      {list.data && list.data.total > list.data.limit && (
        <View className="flex-row gap-2">
          <Btn
            label="‹"
            onPress={() => setOffset(Math.max(0, offset - PAGE))}
            busy={offset === 0}
          />
          <Btn
            label="›"
            onPress={() => setOffset(offset + PAGE)}
            busy={offset + PAGE >= list.data.total}
          />
        </View>
      )}
    </View>
  );
}

function Thread({
  shop,
  conversationId,
  canReply,
  onOpenCustomer,
  onBack,
}: {
  shop: ShopMembership;
  conversationId: string;
  canReply: boolean;
  onOpenCustomer: ((customerId: string) => void) | undefined;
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

  if (conversation.isPending)
    return <Text className="text-sm text-slate-700">{t("conversations.loading")}</Text>;
  if (conversation.isError) {
    return (
      <View className="gap-3">
        <Btn label={t("conversations.back")} onPress={onBack} />
        <ErrorText>{errorMessage(conversation.error)}</ErrorText>
      </View>
    );
  }
  const c = conversation.data;
  return (
    <View className="gap-4">
      <Btn label={t("conversations.back")} onPress={onBack} />
      <View className="gap-1">
        <Text className="text-lg font-semibold text-slate-900">
          {conversationTitle(c, t("conversations.unknownCustomer"))}
        </Text>
        <Text className="text-sm text-slate-600">{channelName(c.channel_key, t)}</Text>
        {onOpenCustomer && (
          <Pressable
            accessibilityRole="link"
            onPress={() => onOpenCustomer(c.customer_id)}
            className="self-start"
          >
            <Text className="text-sm text-slate-900 underline">
              {t("conversations.viewCustomer")}
            </Text>
          </Pressable>
        )}
      </View>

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
        <View className="gap-3 rounded border border-slate-200 p-3">
          <Choice
            label={t("conversations.status.title")}
            value={c.status}
            disabled={update.isPending}
            onChange={(v) => update.mutate({ status: v as ConversationStatus })}
            options={CONVERSATION_STATUSES.map((s) => ({
              value: s,
              label: t(`conversations.status.${s}`),
            }))}
          />
          <Choice
            label={t("conversations.aiMode.title")}
            value={c.ai_mode}
            disabled={update.isPending}
            onChange={(v) => update.mutate({ ai_mode: v as AiMode })}
            options={AI_MODES.map((m) => ({ value: m, label: t(`conversations.aiMode.${m}`) }))}
          />
          <View className="gap-1">
            <Text className="text-sm text-slate-700">{t("conversations.assign.title")}</Text>
            <Text className="text-sm text-slate-600">
              {t(
                c.assigned_membership_id
                  ? "conversations.assign.other"
                  : "conversations.assign.unassigned",
              )}
            </Text>
            {c.assigned_membership_id === null ? (
              <Btn
                busy={update.isPending}
                label={t("conversations.assign.takeIt")}
                onPress={() => update.mutate({ assigned_membership_id: "me" })}
              />
            ) : (
              <Btn
                busy={update.isPending}
                label={t("conversations.assign.giveBack")}
                onPress={() => update.mutate({ assigned_membership_id: null })}
              />
            )}
          </View>
          <Text className="text-xs text-slate-500">{t("conversations.aiHint")}</Text>
          {update.isError && <ErrorText>{errorMessage(update.error)}</ErrorText>}
        </View>
      )}

      <View className="gap-2">
        <MessageChunk shop={shop} conversationId={conversationId} before={undefined} />
      </View>

      <FollowupTasks shop={shop} conversationId={conversationId} canAct={canReply} />

      <AssistantNotes shop={shop} conversationId={conversationId} />

      {canReply &&
        (needsTemplate(c.channel_key, c.last_inbound_at) ? (
          <TemplatePicker shop={shop} conversationId={conversationId} />
        ) : (
          <Composer shop={shop} conversationId={conversationId} />
        ))}
    </View>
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

  if (page.isPending)
    return <Text className="text-sm text-slate-700">{t("conversations.loadingMessages")}</Text>;
  if (page.isError) return <ErrorText>{errorMessage(page.error)}</ErrorText>;
  const next = page.data.next_before;
  // The server sends newest first; a thread reads oldest first.
  const ordered = [...page.data.messages].reverse();
  return (
    <>
      {next && !showOlder && (
        <Btn label={t("conversations.olderMessages")} onPress={() => setShowOlder(true)} />
      )}
      {next && showOlder && (
        <MessageChunk shop={shop} conversationId={conversationId} before={next} />
      )}
      {before === undefined && ordered.length === 0 && (
        <Text className="text-sm text-slate-600">{t("conversations.noMessages")}</Text>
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
    <View
      className={`gap-1 rounded border p-2 ${mine ? "self-end border-slate-300 bg-slate-100" : "self-start border-slate-200"}`}
      style={{ maxWidth: "85%" }}
    >
      <Text className="text-xs text-slate-500">{t(`conversations.sender.${m.sender_type}`)}</Text>
      {m.text !== null && <Text className="text-sm text-slate-900">{m.text}</Text>}
      {m.media && (
        <Text className="text-sm text-slate-700">{t(`conversations.media.${m.media.kind}`)}</Text>
      )}
      {m.media?.kind === "audio" &&
        (m.media.transcript ? (
          <Text className="text-sm text-slate-700">
            {t("conversations.transcript")}: {m.media.transcript}
          </Text>
        ) : (
          <Text className="text-xs text-slate-500">{t("conversations.transcriptNone")}</Text>
        ))}
      {m.media?.kind === "image" && m.media.analysis && (
        <View className="gap-1 rounded border border-slate-200 p-1">
          <Text className="text-xs text-slate-700">
            {t(`conversations.pictureHint.${m.media.analysis.kind}`)}
          </Text>
          {m.media.analysis.summary !== "" && (
            <Text className="text-xs text-slate-700">{m.media.analysis.summary}</Text>
          )}
          {m.media.analysis.needs_merchant && (
            <Text className="text-xs text-slate-500">
              {t("conversations.pictureHint.needsYou")}
            </Text>
          )}
        </View>
      )}
      {m.media && <MessageMedia shopId={shopId} conversationId={conversationId} message={m} />}
      {m.text === null && !m.media && (
        <Text className="text-sm text-slate-500">{t("conversations.noText")}</Text>
      )}
      <Text className="text-xs text-slate-500">
        {new Date(m.created_at).toLocaleString()}
        {mine ? ` · ${t(`conversations.delivery.${m.delivery_status}`)}` : ""}
      </Text>
      {failed && <Text className="text-xs text-red-700">{t(failed.key, failed.values)}</Text>}
      {m.throttled && (
        <Text className="text-xs text-amber-700">{t("conversations.throttled")}</Text>
      )}
    </View>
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
    <View className="gap-2">
      <Text className="text-sm text-slate-700">{t("conversations.reply")}</Text>
      <TextInput
        value={text}
        onChangeText={setText}
        placeholder={t("conversations.replyPlaceholder")}
        accessibilityLabel={t("conversations.reply")}
        multiline
        maxLength={4096}
        className={inputClass}
        style={{ minHeight: 80, textAlignVertical: "top" }}
      />
      <Text className="text-xs text-slate-500">{t("conversations.queuedNote")}</Text>
      {fieldError && <ErrorText>{t("errors.validation_error")}</ErrorText>}
      {send.isError && <ErrorText>{errorMessage(send.error)}</ErrorText>}
      {done && (
        <Text className="text-sm text-slate-900">
          {t(done === "saved" ? "conversations.sent" : "conversations.repeated")}
        </Text>
      )}
      <Btn
        primary
        busy={send.isPending}
        label={send.isPending ? t("conversations.sending") : t("conversations.send")}
        onPress={submit}
      />
    </View>
  );
}

/**
 * Shown instead of the text box when a WhatsApp conversation is outside the 24 hour window (phase 22E): only an approved template may be
 * sent then. Same rules and hooks as the web screen. One idempotency key per press, kept on failure and renewed on success.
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
    <View className="gap-2 rounded border border-amber-300 p-3">
      <Text className="text-sm font-semibold text-slate-900">
        {t("conversations.template.title")}
      </Text>
      <Text className="text-xs text-slate-600">{t("conversations.template.windowClosed")}</Text>
      {templates.isPending && (
        <Text className="text-sm text-slate-700">{t("conversations.template.loading")}</Text>
      )}
      {templates.isError && <ErrorText>{errorMessage(templates.error)}</ErrorText>}
      {templates.data && list.length === 0 && (
        <Text className="text-sm text-slate-600">{t("conversations.template.none")}</Text>
      )}
      {list.length > 0 && (
        <Choice
          label={t("conversations.template.choose")}
          value={chosenId}
          disabled={send.isPending}
          onChange={choose}
          options={list.map((x) => ({ value: x.id, label: `${x.name} (${x.language_code})` }))}
        />
      )}
      {chosen &&
        Array.from({ length: chosen.variables }, (_, i) => (
          <View key={i} className="gap-1">
            <Text className="text-sm text-slate-700">
              {t("conversations.template.value", { n: i + 1 })}
            </Text>
            <TextInput
              value={values[i] ?? ""}
              onChangeText={(v) => setValues((prev) => Object.assign([...prev], { [i]: v }))}
              accessibilityLabel={t("conversations.template.value", { n: i + 1 })}
              maxLength={200}
              className={inputClass}
            />
          </View>
        ))}
      {chosen && (
        <>
          <Text className="text-xs text-slate-500">{t("conversations.template.preview")}</Text>
          <Text className="rounded bg-slate-50 p-2 text-sm text-slate-900">
            {renderTemplate(chosen.body, values)}
          </Text>
        </>
      )}
      {badField && <ErrorText>{t("errors.validation_error")}</ErrorText>}
      {send.isError && <ErrorText>{errorMessage(send.error)}</ErrorText>}
      {done && (
        <Text className="text-sm text-slate-900">
          {t(done === "saved" ? "conversations.template.saved" : "conversations.template.repeated")}
        </Text>
      )}
      <Btn
        primary
        busy={send.isPending || !chosen}
        label={
          send.isPending ? t("conversations.template.sending") : t("conversations.template.send")
        }
        onPress={submit}
      />
    </View>
  );
}

/** The notes the merchant assistant left on this conversation (phase 136). Read only; plain Text only (a note is written by the model and may echo a customer). */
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
    <View className="gap-1">
      <Text className="text-sm font-semibold">
        {t("conversations.aiNotes.title")}
        {notes.data ? ` (${list.length})` : ""}
      </Text>
      <Text className="text-xs text-slate-600">{t("conversations.aiNotes.hint")}</Text>
      {notes.isError && <ErrorText>{t("conversations.aiNotes.failed")}</ErrorText>}
      {notes.data && list.length === 0 && (
        <Text className="text-sm text-slate-600">{t("conversations.aiNotes.empty")}</Text>
      )}
      {list.map((n) => (
        <View key={n.id} className="border-t border-slate-200 py-2">
          <Text className="text-sm">{n.text}</Text>
          <Text className="text-xs text-slate-600">
            {t("conversations.aiNotes.by")} · {new Date(n.created_at).toLocaleString()}
          </Text>
        </View>
      ))}
    </View>
  );
}

/** The banner when the assistant asked for a person (phase 137): shown while the conversation waits for a person and the assistant is stopped, with the reason the assistant gave. A person turns the assistant back on. Plain Text only. */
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
    <View className="gap-1 rounded border border-amber-300 bg-amber-50 p-3">
      <Text className="font-semibold">{t("conversations.handoff.title")}</Text>
      <Text>{handoff.text}</Text>
      <Text className="text-xs text-slate-600">
        {new Date(handoff.created_at).toLocaleString()} · {t("conversations.handoff.stopped")}
      </Text>
      {canReply && <Btn busy={busy} label={t("conversations.handoff.resume")} onPress={onResume} />}
    </View>
  );
}

/** The follow-up tasks the merchant assistant set on this conversation (phase 143). Open ones first, each with a "Mark done" button for a person who may act on the conversation; done ones struck through. Plain Text only. */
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
    <View className="gap-1">
      <Text className="text-sm font-semibold">
        {t("conversations.followups.title")}
        {tasks.data ? ` (${openCount} ${t("conversations.followups.open")})` : ""}
      </Text>
      <Text className="text-xs text-slate-600">{t("conversations.followups.hint")}</Text>
      {tasks.isError && <ErrorText>{t("conversations.followups.failed")}</ErrorText>}
      {done.isError && <ErrorText>{t("conversations.followups.doneFailed")}</ErrorText>}
      {tasks.data && openCount === 0 && (
        <Text className="text-sm text-slate-600">{t("conversations.followups.empty")}</Text>
      )}
      {list.map((x) => (
        <View key={x.id} className="gap-1 border-t border-slate-200 py-2">
          <Text className={x.status === "done" ? "text-sm text-slate-500 line-through" : "text-sm"}>
            {x.title}
          </Text>
          <Text className="text-xs text-slate-600">
            {x.status === "done" && x.done_at !== null
              ? `${t("conversations.followups.doneAt")} · ${new Date(x.done_at).toLocaleString()}`
              : `${x.due_at !== null ? `${t("conversations.followups.due")} ${new Date(x.due_at).toLocaleString()}` : t("conversations.followups.noDue")} · ${t("conversations.followups.by")}`}
          </Text>
          {x.status === "open" && canAct && (
            <Btn
              busy={done.isPending}
              label={t("conversations.followups.markDone")}
              onPress={() => done.mutate(x.id)}
            />
          )}
        </View>
      ))}
    </View>
  );
}
