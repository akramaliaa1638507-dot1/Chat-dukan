"use client";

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

const button = "rounded bg-slate-900 px-3 py-1 text-white disabled:opacity-50";
const plainButton = "rounded border border-slate-300 px-3 py-1 disabled:opacity-50";
const input = "rounded border border-slate-300 px-2 py-1";

/** The merchant assistant chat of the active shop (phase 33B-3a). Needs ai.use; the server decides again on every call. Threads are private to the person. */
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

  if (threads.isPending) return <p className="mt-6 text-sm">{t("aiAssistant.loading")}</p>;
  if (threads.error)
    return (
      <p role="alert" className="mt-6 text-sm text-red-700">
        {errorMessage(threads.error)}
      </p>
    );

  const shown = threads.data.threads.filter((x) => (x.status === "archived") === showArchived);
  const open = threads.data.threads.find((x) => x.id === openId) ?? null;

  return (
    <div className="mt-4 space-y-4 text-sm">
      <p className="text-slate-600">{t("aiAssistant.privateNote")}</p>
      {!threads.data.assistant_available && (
        <p role="status" className="rounded border border-amber-300 bg-amber-50 p-2">
          {t("aiAssistant.unavailable")}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-semibold">{t("aiAssistant.threads")}</h2>
        <button
          type="button"
          className={button}
          disabled={create.isPending || !threads.data.assistant_available}
          onClick={() =>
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
        >
          {t("aiAssistant.newChat")}
        </button>
        <button
          type="button"
          className={plainButton}
          onClick={() => setShowArchived(!showArchived)}
        >
          {showArchived ? t("aiAssistant.hideArchived") : t("aiAssistant.showArchived")}
        </button>
      </div>
      {create.error && (
        <p role="alert" className="text-red-700">
          {errorMessage(create.error)}
        </p>
      )}
      {shown.length === 0 ? (
        <p className="text-slate-600">{t("aiAssistant.noThreads")}</p>
      ) : (
        <ul className="divide-y divide-slate-200 rounded border border-slate-200">
          {shown.map((x) => (
            <li key={x.id}>
              <button
                type="button"
                className={`flex w-full justify-between px-3 py-2 text-start ${x.id === openId ? "bg-slate-100" : ""}`}
                onClick={() => setOpenId(x.id)}
              >
                <span>{threadLabel(x, t("aiAssistant.untitled"))}</span>
                <span className="text-slate-500">
                  {t("aiAssistant.messages", { count: x.message_count })}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {open && (
        <Thread
          key={open.id}
          shopId={shop.id}
          thread={open}
          available={threads.data.assistant_available}
          onGone={() => setOpenId(null)}
        />
      )}
    </div>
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
    <section
      className="space-y-3 rounded border border-slate-200 p-3"
      aria-label={threadLabel(thread, t("aiAssistant.untitled"))}
    >
      <div className="flex flex-wrap items-center gap-2">
        {renaming ? (
          <>
            <label className="sr-only" htmlFor="assistant-title">
              {t("aiAssistant.titleLabel")}
            </label>
            <input
              id="assistant-title"
              className={input}
              value={title}
              maxLength={ASSISTANT_LIMITS.maxTitleLength}
              onChange={(e) => setTitle(e.target.value)}
            />
            <button
              type="button"
              className={button}
              disabled={update.isPending}
              onClick={() =>
                update.mutate(
                  {
                    threadId: thread.id,
                    body: { title: title.trim() === "" ? null : title.trim() },
                  },
                  { onSuccess: () => setRenaming(false) },
                )
              }
            >
              {t("aiAssistant.save")}
            </button>
            <button type="button" className={plainButton} onClick={() => setRenaming(false)}>
              {t("aiAssistant.cancel")}
            </button>
          </>
        ) : (
          <>
            <h3 className="font-semibold">{threadLabel(thread, t("aiAssistant.untitled"))}</h3>
            <button
              type="button"
              className={plainButton}
              onClick={() => {
                setTitle(thread.title ?? "");
                setRenaming(true);
              }}
            >
              {t("aiAssistant.rename")}
            </button>
            <button
              type="button"
              className={plainButton}
              disabled={update.isPending}
              onClick={() =>
                update.mutate({
                  threadId: thread.id,
                  body: { status: archived ? "open" : "archived" },
                })
              }
            >
              {archived ? t("aiAssistant.unarchive") : t("aiAssistant.archive")}
            </button>
            {asking ? (
              <>
                <span>{t("aiAssistant.deleteAsk")}</span>
                <button
                  type="button"
                  className={button}
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(thread.id, { onSuccess: onGone })}
                >
                  {t("aiAssistant.deleteConfirm")}
                </button>
                <button type="button" className={plainButton} onClick={() => setAsking(false)}>
                  {t("aiAssistant.cancel")}
                </button>
              </>
            ) : (
              <button type="button" className={plainButton} onClick={() => setAsking(true)}>
                {t("aiAssistant.delete")}
              </button>
            )}
          </>
        )}
      </div>
      {(update.error || remove.error) && (
        <p role="alert" className="text-red-700">
          {errorMessage(update.error ?? remove.error)}
        </p>
      )}

      {messages.isPending ? (
        <p>{t("aiAssistant.loading")}</p>
      ) : messages.error ? (
        <p role="alert" className="text-red-700">
          {errorMessage(messages.error)}
        </p>
      ) : list.length === 0 ? (
        <p className="text-slate-600">{t("aiAssistant.empty")}</p>
      ) : (
        <ol className="space-y-2" aria-live="polite">
          {list.map((m) => (
            <li key={m.id} className={m.role === "user" ? "text-end" : ""}>
              <span className="block text-xs text-slate-500">
                {m.role === "user" ? t("aiAssistant.you") : t("aiAssistant.assistant")}
              </span>
              {/* Plain text only: the text is never shown as HTML. */}
              <span className="inline-block max-w-full whitespace-pre-wrap break-words rounded bg-slate-100 px-2 py-1 text-start">
                {m.text}
              </span>
            </li>
          ))}
        </ol>
      )}
      {waitingForAnswer(list) && (
        <p role="status" className="text-slate-600">
          {answerIsLate(list, Date.now()) ? t("aiAssistant.late") : t("aiAssistant.waiting")}
        </p>
      )}

      {archived ? (
        <p className="text-slate-600">{t("aiAssistant.archivedNote")}</p>
      ) : (
        <div className="space-y-2">
          <label className="sr-only" htmlFor="assistant-text">
            {t("aiAssistant.placeholder")}
          </label>
          <textarea
            id="assistant-text"
            className={`${input} w-full`}
            rows={3}
            maxLength={ASSISTANT_LIMITS.maxTextLength}
            placeholder={t("aiAssistant.placeholder")}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setKey(null);
            }}
          />
          <button
            type="button"
            className={button}
            disabled={!available || trimmed.length === 0 || send.isPending}
            onClick={submit}
          >
            {send.isPending ? t("aiAssistant.sending") : t("aiAssistant.send")}
          </button>
          {send.error && (
            <p role="alert" className="text-red-700">
              {errorMessage(send.error)}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
