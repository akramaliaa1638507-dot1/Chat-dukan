"use client";

import { AI_MEMORY_DAYS, RETENTION_CHAT_DAYS, RETENTION_MEDIA_DAYS } from "@chatdukan/shared";
import type { RetentionSettings } from "@chatdukan/shared";
import {
  useActiveShop,
  useDataRequests,
  usePrivacySettings,
  useUpdatePrivacySettings,
} from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import type { FormEvent } from "react";

/**
 * Retention choices and the history of export and deletion requests. Shown only to people whose role has
 * privacy.manage. This is a convenience: the server checks the permission again on every call.
 */
export function PrivacyPanel() {
  const { activeShop } = useActiveShop();
  if (!activeShop || !activeShop.permissions.includes("privacy.manage")) return null;
  return <PrivacyForm shopId={activeShop.id} />;
}

function PrivacyForm({ shopId }: { shopId: string }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const settings = usePrivacySettings(shopId);
  const requests = useDataRequests(shopId);
  const save = useUpdatePrivacySettings(shopId);
  const [draft, setDraft] = useState<RetentionSettings | null>(null);
  const [saved, setSaved] = useState(false);

  if (settings.isPending) return <p className="mt-6 text-sm">{t("privacy.loading")}</p>;
  if (settings.isError) {
    return (
      <p role="alert" className="mt-6 text-sm text-red-700">
        {errorMessage(settings.error)}
      </p>
    );
  }

  const server: RetentionSettings = {
    retention_chat_days: settings.data.retention_chat_days,
    retention_media_days: settings.data.retention_media_days,
    ai_memory_days: settings.data.ai_memory_days,
  };
  const current = draft ?? server;

  function change(field: keyof RetentionSettings, value: number) {
    setSaved(false);
    setDraft({ ...current, [field]: value });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    save.mutate(current, {
      onSuccess: () => {
        setDraft(null);
        setSaved(true);
      },
    });
  }

  const fields: { field: keyof RetentionSettings; label: string; options: readonly number[] }[] = [
    { field: "retention_chat_days", label: t("privacy.chatDays"), options: RETENTION_CHAT_DAYS },
    { field: "retention_media_days", label: t("privacy.mediaDays"), options: RETENTION_MEDIA_DAYS },
    { field: "ai_memory_days", label: t("privacy.aiMemoryDays"), options: AI_MEMORY_DAYS },
  ];

  return (
    <section className="mt-6 rounded border border-slate-200 p-4 text-sm">
      <h2 className="font-medium">{t("privacy.title")}</h2>
      {!settings.data.customized && (
        <p className="mt-1 text-slate-600">{t("privacy.defaultsNote")}</p>
      )}
      <form onSubmit={submit} className="mt-3 flex flex-col gap-3">
        {fields.map(({ field, label, options }) => (
          <label key={field} className="flex flex-col gap-1">
            {label}
            <select
              value={current[field]}
              onChange={(e) => change(field, Number(e.target.value))}
              className="rounded border border-slate-300 px-2 py-1"
            >
              {options.map((days) => (
                <option key={days} value={days}>
                  {t("privacy.days", { count: days })}
                </option>
              ))}
            </select>
          </label>
        ))}
        <p className="text-slate-600">{t("privacy.orderNote")}</p>
        {save.isError && (
          <p role="alert" className="text-red-700">
            {errorMessage(save.error)}
          </p>
        )}
        {saved && <p className="text-green-700">{t("privacy.saved")}</p>}
        <button
          type="submit"
          disabled={save.isPending || draft === null}
          className="self-start rounded bg-slate-900 px-3 py-1 text-white disabled:opacity-50"
        >
          {save.isPending ? t("privacy.saving") : t("privacy.save")}
        </button>
      </form>

      <h3 className="mt-5 font-medium">{t("privacy.requestsTitle")}</h3>
      {requests.isError && <p className="mt-1 text-red-700">{errorMessage(requests.error)}</p>}
      {requests.isSuccess && requests.data.requests.length === 0 && (
        <p className="mt-1 text-slate-600">{t("privacy.noRequests")}</p>
      )}
      {requests.isSuccess && requests.data.requests.length > 0 && (
        <ul className="mt-2 divide-y divide-slate-200 rounded border border-slate-200">
          {requests.data.requests.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3 p-2">
              <span>{t(`privacy.type.${r.type}`)}</span>
              <span className="text-slate-600">{t(`privacy.status.${r.status}`)}</span>
              <span className="text-slate-500">
                {new Date(r.requested_at).toLocaleDateString()}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-slate-600">{t("privacy.requestsLater")}</p>
    </section>
  );
}
