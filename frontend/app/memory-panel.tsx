"use client";

import type { MemoryKind, ShopMembership } from "@chatdukan/shared";
import { MEMORY_KINDS, MEMORY_LIMITS, checkMemoryText } from "@chatdukan/shared";
import {
  useActiveShop,
  useAddMemory,
  useDeleteMemory,
  useMemoryItems,
  useUpdateMemory,
} from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";

const button = "rounded bg-slate-900 px-3 py-1 text-white disabled:opacity-50";
const plainButton = "rounded border border-slate-300 px-3 py-1 disabled:opacity-50";
const input = "rounded border border-slate-300 px-2 py-1";

/**
 * The assistant memory of the active shop (phase 33B-3e, web). Needs ai.use to see it; adding, renewing and deleting need ai.manage (the server
 * decides again on every call). The text is shown as text. The check before sending is the SAME shared check the server and the database use.
 */
export function MemoryPanel() {
  const { activeShop } = useActiveShop();
  if (!activeShop || !activeShop.permissions.includes("ai.use")) return null;
  return <Memory shop={activeShop} />;
}

function Memory({ shop }: { shop: ShopMembership }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const canManage = shop.permissions.includes("ai.manage");
  const items = useMemoryItems(shop.id);
  const add = useAddMemory(shop.id);
  const update = useUpdateMemory(shop.id);
  const remove = useDeleteMemory(shop.id);
  const [kind, setKind] = useState<MemoryKind>("business_fact");
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [askId, setAskId] = useState<string | null>(null);

  if (items.isPending) return <p className="mt-6 text-sm">{t("aiMemory.loading")}</p>;
  if (items.error)
    return (
      <p role="alert" className="mt-6 text-sm text-red-700">
        {errorMessage(items.error)}
      </p>
    );

  const submit = () => {
    const checked = checkMemoryText(text);
    if (!checked.ok) {
      setProblem(checked.problem);
      return;
    }
    setProblem(null);
    add.mutate({ kind, content: checked.text }, { onSuccess: () => setText("") });
  };

  return (
    <section className="mt-8 space-y-4 text-sm">
      <h2 className="text-lg font-semibold">{t("aiMemory.title")}</h2>
      <p className="text-slate-600">{t("aiMemory.note")}</p>
      <p className="text-slate-500">
        {t("aiMemory.full", {
          count: items.data.items.filter((i) => !i.expired).length,
          max: items.data.max_items,
        })}
      </p>
      {items.data.items.length === 0 ? (
        <p className="text-slate-600">{t("aiMemory.empty")}</p>
      ) : (
        <ul className="divide-y divide-slate-200 rounded border border-slate-200">
          {items.data.items.map((i) => (
            <li key={i.id} className="space-y-1 px-3 py-2">
              <p className="text-xs text-slate-500">{t(`aiMemory.kinds.${i.kind}`)}</p>
              <p className="whitespace-pre-wrap break-words">{i.content}</p>
              <p className={i.expired ? "text-amber-700" : "text-slate-500"}>
                {i.expired
                  ? t("aiMemory.expired")
                  : t("aiMemory.expires", { date: new Date(i.expires_at).toLocaleDateString() })}
              </p>
              {canManage && askId !== i.id && (
                <div className="flex gap-2">
                  <button
                    type="button"
                    className={plainButton}
                    disabled={update.isPending}
                    onClick={() => update.mutate({ itemId: i.id, body: { renew: true } })}
                  >
                    {t("aiMemory.renew")}
                  </button>
                  <button type="button" className={plainButton} onClick={() => setAskId(i.id)}>
                    {t("aiMemory.delete")}
                  </button>
                </div>
              )}
              {canManage && askId === i.id && (
                <div role="alert" className="space-y-2">
                  <p>{t("aiMemory.deleteAsk")}</p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      className={button}
                      disabled={remove.isPending}
                      onClick={() => remove.mutate(i.id, { onSuccess: () => setAskId(null) })}
                    >
                      {t("aiMemory.deleteConfirm")}
                    </button>
                    <button type="button" className={plainButton} onClick={() => setAskId(null)}>
                      {t("aiMemory.cancel")}
                    </button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {(update.error || remove.error) && (
        <p role="alert" className="text-red-700">
          {errorMessage(update.error ?? remove.error)}
        </p>
      )}
      {canManage ? (
        <div className="space-y-2">
          <label className="block">
            <span className="me-2">{t("aiMemory.kind")}</span>
            <select
              className={input}
              value={kind}
              onChange={(e) => setKind(e.target.value as MemoryKind)}
            >
              {MEMORY_KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(`aiMemory.kinds.${k}`)}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="block">{t("aiMemory.textLabel")}</span>
            <textarea
              className={`${input} w-full`}
              rows={3}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setProblem(null);
              }}
            />
          </label>
          <p className="text-slate-500">
            {t("aiMemory.counter", { count: text.length, max: MEMORY_LIMITS.maxTextLength })}
          </p>
          {problem && (
            <p role="alert" className="text-red-700">
              {t(`aiMemory.problems.${problem}`)}
            </p>
          )}
          {add.error && (
            <p role="alert" className="text-red-700">
              {errorMessage(add.error)}
            </p>
          )}
          <button
            type="button"
            className={button}
            disabled={add.isPending || text.trim() === ""}
            onClick={submit}
          >
            {add.isPending ? t("aiMemory.adding") : t("aiMemory.add")}
          </button>
        </div>
      ) : (
        <p className="text-slate-600">{t("aiMemory.readOnly")}</p>
      )}
    </section>
  );
}
