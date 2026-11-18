import {
  AI_MODES,
  CONVERSATION_STATUSES,
  conversationTitle,
  newIdempotencyKey,
  replyToRequest,
} from "@chatdukan/shared";
import type {
  AiMode,
  ConversationStatus,
  ConversationSummary,
  Message,
  ShopMembership,
} from "@chatdukan/shared";
import {
  useActiveShop,
  useConversation,
  useConversationMessages,
  useConversations,
  useMarkRead,
  useSendMessage,
  useUpdateConversation,
} from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useEffect, useRef, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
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

      {canReply && <Composer shop={shop} conversationId={conversationId} />}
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
        <Bubble key={m.id} m={m} />
      ))}
    </>
  );
}

function Bubble({ m }: { m: Message }) {
  const { t } = useTranslation();
  const mine = m.direction === "out";
  return (
    <View
      className={`gap-1 rounded border p-2 ${mine ? "self-end border-slate-300 bg-slate-100" : "self-start border-slate-200"}`}
      style={{ maxWidth: "85%" }}
    >
      <Text className="text-xs text-slate-500">{t(`conversations.sender.${m.sender_type}`)}</Text>
      {m.text !== null && <Text className="text-sm text-slate-900">{m.text}</Text>}
      {m.media && (
        <Text className="text-sm text-slate-700">
          {t(`conversations.media.${m.media.kind}`)}
          {m.media.transcript ? ` · ${t("conversations.transcript")}: ${m.media.transcript}` : ""}
        </Text>
      )}
      {m.text === null && !m.media && (
        <Text className="text-sm text-slate-500">{t("conversations.noText")}</Text>
      )}
      <Text className="text-xs text-slate-500">
        {new Date(m.created_at).toLocaleString()}
        {mine ? ` · ${t(`conversations.delivery.${m.delivery_status}`)}` : ""}
      </Text>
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
