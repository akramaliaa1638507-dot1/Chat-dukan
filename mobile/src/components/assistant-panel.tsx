import type { AssistantThread, ShopMembership } from "@chatdukan/shared";
import {
  ASSISTANT_LIMITS,
  answerIsLate,
  newIdempotencyKey,
  threadLabel,
  waitingForAnswer,
} from "@chatdukan/shared";
import {
  useActiveShop,
  useAssistantMessages,
  useAssistantThreads,
  useCreateAssistantThread,
  useDeleteAssistantThread,
  useSendAssistantMessage,
  useUpdateAssistantThread,
} from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { Btn, ErrorText, inputClass } from "./ui";

/** The merchant assistant chat on the phone (phase 33B-3b), same hooks, rules and texts as the web screen. Needs ai.use; the server decides again on every call. Threads are private to the person. */
export function AssistantPanel() {
  const { activeShop } = useActiveShop();
  if (!activeShop || !activeShop.permissions.includes("ai.use")) return null;
  return <Assistant shop={activeShop} />;
}

function Assistant({ shop }: { shop: ShopMembership }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const [showArchived, setShowArchived] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const threads = useAssistantThreads(shop.id);
  const create = useCreateAssistantThread(shop.id);

  if (threads.isPending)
    return <Text className="mt-2 text-sm text-slate-700">{t("aiAssistant.loading")}</Text>;
  if (threads.error) return <ErrorText>{errorMessage(threads.error)}</ErrorText>;

  const shown = threads.data.threads.filter((x) => (x.status === "archived") === showArchived);
  const open = threads.data.threads.find((x) => x.id === openId) ?? null;

  return (
    <View className="mt-2 gap-3">
      <Text className="text-sm text-slate-600">{t("aiAssistant.privateNote")}</Text>
      {!threads.data.assistant_available ? (
        <Text
          accessibilityRole="alert"
          className="rounded border border-amber-300 bg-amber-50 p-2 text-sm text-slate-900"
        >
          {t("aiAssistant.unavailable")}
        </Text>
      ) : null}
      <Text className="text-base font-semibold text-slate-900">{t("aiAssistant.threads")}</Text>
      <View className="flex-row flex-wrap gap-2">
        <Btn
          primary
          busy={create.isPending || !threads.data.assistant_available}
          label={t("aiAssistant.newChat")}
          onPress={() =>
            create.mutate(
              {},
              {
                onSuccess: (made) => {
                  setShowArchived(false);
                  setOpenId(made.id);
                },
              },
            )
          }
        />
        <Btn
          label={showArchived ? t("aiAssistant.hideArchived") : t("aiAssistant.showArchived")}
          onPress={() => setShowArchived(!showArchived)}
        />
      </View>
      {create.error ? <ErrorText>{errorMessage(create.error)}</ErrorText> : null}
      {shown.length === 0 ? (
        <Text className="text-sm text-slate-600">{t("aiAssistant.noThreads")}</Text>
      ) : (
        <View className="rounded border border-slate-200">
          {shown.map((x) => (
            <Pressable
              key={x.id}
              accessibilityRole="button"
              onPress={() => setOpenId(x.id)}
              className={`flex-row justify-between border-b border-slate-200 px-3 py-3 ${x.id === openId ? "bg-slate-100" : ""}`}
            >
              <Text className="flex-1 text-sm text-slate-900" numberOfLines={1}>
                {threadLabel(x, t("aiAssistant.untitled"))}
              </Text>
              <Text className="ps-2 text-sm text-slate-500">
                {t("aiAssistant.messages", { count: x.message_count })}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
      {open ? (
        <Thread
          key={open.id}
          shopId={shop.id}
          thread={open}
          available={threads.data.assistant_available}
          onGone={() => setOpenId(null)}
        />
      ) : null}
    </View>
  );
}

function Thread({
  shopId,
  thread,
  available,
  onGone,
}: {
  shopId: string;
  thread: AssistantThread;
  available: boolean;
  onGone: () => void;
}) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const messages = useAssistantMessages(shopId, thread.id);
  const send = useSendAssistantMessage(shopId, thread.id);
  const update = useUpdateAssistantThread(shopId);
  const remove = useDeleteAssistantThread(shopId);
  const [text, setText] = useState("");
  // One key per message: a retry of the SAME text after an error reuses it, so the server never stores the message twice.
  const [key, setKey] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [title, setTitle] = useState(thread.title ?? "");
  const [asking, setAsking] = useState(false);

  const list = messages.data?.messages ?? [];
  const archived = thread.status === "archived";
  const trimmed = text.trim();
  const submit = () => {
    if (trimmed.length === 0 || send.isPending) return;
    const idempotency_key = key ?? newIdempotencyKey();
    setKey(idempotency_key);
    send.mutate(
      { text: trimmed, idempotency_key },
      {
        onSuccess: () => {
          setText("");
          setKey(null);
        },
      },
    );
  };

  return (
    <View className="gap-3 rounded border border-slate-200 p-3">
      {renaming ? (
        <View className="gap-2">
          <Text className="text-sm text-slate-700">{t("aiAssistant.titleLabel")}</Text>
          <TextInput
            value={title}
            onChangeText={setTitle}
            maxLength={ASSISTANT_LIMITS.maxTitleLength}
            className={inputClass}
          />
          <View className="flex-row flex-wrap gap-2">
            <Btn
              primary
              busy={update.isPending}
              label={t("aiAssistant.save")}
              onPress={() =>
                update.mutate(
                  {
                    threadId: thread.id,
                    body: { title: title.trim() === "" ? null : title.trim() },
                  },
                  { onSuccess: () => setRenaming(false) },
                )
              }
            />
            <Btn label={t("aiAssistant.cancel")} onPress={() => setRenaming(false)} />
          </View>
        </View>
      ) : (
        <View className="gap-2">
          <Text className="text-base font-semibold text-slate-900">
            {threadLabel(thread, t("aiAssistant.untitled"))}
          </Text>
          <View className="flex-row flex-wrap gap-2">
            <Btn
              label={t("aiAssistant.rename")}
              onPress={() => {
                setTitle(thread.title ?? "");
                setRenaming(true);
              }}
            />
            <Btn
              busy={update.isPending}
              label={archived ? t("aiAssistant.unarchive") : t("aiAssistant.archive")}
              onPress={() =>
                update.mutate({
                  threadId: thread.id,
                  body: { status: archived ? "open" : "archived" },
                })
              }
            />
            {asking ? null : (
              <Btn label={t("aiAssistant.delete")} onPress={() => setAsking(true)} />
            )}
          </View>
          {asking ? (
            <View className="gap-2">
              <Text className="text-sm text-slate-900">{t("aiAssistant.deleteAsk")}</Text>
              <View className="flex-row flex-wrap gap-2">
                <Btn
                  primary
                  busy={remove.isPending}
                  label={t("aiAssistant.deleteConfirm")}
                  onPress={() => remove.mutate(thread.id, { onSuccess: onGone })}
                />
                <Btn label={t("aiAssistant.cancel")} onPress={() => setAsking(false)} />
              </View>
            </View>
          ) : null}
        </View>
      )}
      {update.error || remove.error ? (
        <ErrorText>{errorMessage(update.error ?? remove.error)}</ErrorText>
      ) : null}

      {messages.isPending ? (
        <Text className="text-sm text-slate-700">{t("aiAssistant.loading")}</Text>
      ) : messages.error ? (
        <ErrorText>{errorMessage(messages.error)}</ErrorText>
      ) : list.length === 0 ? (
        <Text className="text-sm text-slate-600">{t("aiAssistant.empty")}</Text>
      ) : (
        <View className="gap-2">
          {list.map((m) => (
            <View key={m.id} className={m.role === "user" ? "items-end" : "items-start"}>
              <Text className="text-xs text-slate-500">
                {m.role === "user" ? t("aiAssistant.you") : t("aiAssistant.assistant")}
              </Text>
              {/* Plain text only: the text is never rendered as markup. */}
              <Text className="max-w-full rounded bg-slate-100 px-2 py-1 text-sm text-slate-900">
                {m.text}
              </Text>
            </View>
          ))}
        </View>
      )}
      {waitingForAnswer(list) ? (
        <Text accessibilityRole="alert" className="text-sm text-slate-600">
          {answerIsLate(list, Date.now()) ? t("aiAssistant.late") : t("aiAssistant.waiting")}
        </Text>
      ) : null}

      {archived ? (
        <Text className="text-sm text-slate-600">{t("aiAssistant.archivedNote")}</Text>
      ) : (
        <View className="gap-2">
          <TextInput
            value={text}
            onChangeText={(v) => {
              setText(v);
              setKey(null);
            }}
            multiline
            maxLength={ASSISTANT_LIMITS.maxTextLength}
            placeholder={t("aiAssistant.placeholder")}
            accessibilityLabel={t("aiAssistant.placeholder")}
            className={`${inputClass} min-h-20`}
          />
          <Btn
            primary
            busy={!available || trimmed.length === 0 || send.isPending}
            label={send.isPending ? t("aiAssistant.sending") : t("aiAssistant.send")}
            onPress={submit}
          />
          {send.error ? <ErrorText>{errorMessage(send.error)}</ErrorText> : null}
        </View>
      )}
    </View>
  );
}
