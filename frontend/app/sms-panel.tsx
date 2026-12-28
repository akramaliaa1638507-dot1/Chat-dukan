"use client";

import { useActiveShop, useSaveSmsSettings, useSmsSettings } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";

/** Phase 217: order SMS on or off, its language, and whether we approved it. */
export function SmsPanel() {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const { activeShop } = useActiveShop();
  const shopId = activeShop?.permissions.includes("integrations.manage") ? activeShop.id : null;
  const state = useSmsSettings(shopId);
  const save = useSaveSmsSettings();
  if (shopId === null) return null;
  if (state.isPending) return <p className="mt-6 text-sm">{t("sms.loading")}</p>;
  if (state.isError) return <p role="alert" className="mt-6 text-sm text-red-700">{errorMessage(state.error)}</p>;
  const { enabled, language, approved } = state.data;
  return (
    <section className="mt-6 rounded border border-slate-200 p-4 text-sm">
      <p>{t("sms.intro")}</p>
      {enabled && <p className="mt-3 rounded bg-amber-50 p-3 text-amber-900">{approved ? t("sms.approved") : t("sms.waiting")}</p>}
      <label className="mt-4 block">
        {t("sms.language")}
        <select
          value={language}
          disabled={save.isPending}
          onChange={(e) => save.mutate({ shopId, body: { enabled, language: e.target.value === "en" ? "en" : "ur" } })}
          className="mt-1 min-h-11 w-full rounded border border-slate-300 px-3"
        >
          <option value="ur">اردو</option>
          <option value="en">English</option>
        </select>
      </label>
      {save.isError && <p role="alert" className="mt-2 text-red-700">{errorMessage(save.error)}</p>}
      <button type="button" disabled={save.isPending} onClick={() => save.mutate({ shopId, body: { enabled: !enabled, language } })} className="mt-4 min-h-11 w-full rounded bg-slate-900 px-3 text-white disabled:opacity-50">
        {enabled ? t("sms.turnOff") : t("sms.turnOn")}
      </button>
    </section>
  );
}
