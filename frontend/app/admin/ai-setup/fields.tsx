"use client";

import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";

export const field = "mt-1 block w-full rounded border border-slate-300 p-2";
export const button = "mt-3 min-h-11 rounded border border-slate-300 px-3 disabled:opacity-50";

export function Text({ label, value, onChange, decimal, max, disabled }: { label: string; value: string; onChange: (v: string) => void; decimal?: boolean; max?: number; disabled?: boolean }) {
  return (
    <label className="mt-2 block">{label}
      <input className={field} dir="auto" inputMode={decimal ? "decimal" : "text"} maxLength={max} disabled={disabled} value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

export function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="mt-2 flex min-h-11 items-center gap-2">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

export function Result({ done, error }: { done: boolean; error: unknown }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  if (error) return <p role="alert" className="mt-3 text-red-700">{errorMessage(error)}</p>;
  return done ? <p role="status" className="mt-3">{t("adminAiSetup.saved")}</p> : null;
}
