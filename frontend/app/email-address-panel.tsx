"use client";

import { emailAddressRequestSchema } from "@chatdukan/shared";
import { useActiveShop, useCreateEmailAddress, useEmailAddress } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";

const box = "mt-6 rounded border border-slate-200 p-4 text-sm";

/** Phase 210: show the shop's email address, or create it once. */
export function EmailAddressPanel() {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const { activeShop } = useActiveShop();
  const allowed = activeShop !== null && activeShop.permissions.includes("integrations.manage");
  const shopId = allowed && activeShop ? activeShop.id : null;
  const state = useEmailAddress(shopId);
  const create = useCreateEmailAddress();
  const [name, setName] = useState("");
  const [confirming, setConfirming] = useState(false);
  if (shopId === null) return null;
  if (state.isPending) return <p className={box}>{t("emailAddress.loading")}</p>;
  if (state.isError) return <p role="alert" className={`${box} text-red-700`}>{errorMessage(state.error)}</p>;
  if (!state.data.available) return <p className={`${box} text-slate-600`}>{t("emailAddress.notConfigured")}</p>;
  if (state.data.address) {
    return (
      <section className={box}>
        <p>{t("emailAddress.yours")}</p>
        <p dir="ltr" className="mt-2 select-all break-all text-lg font-semibold">{state.data.address}</p>
      </section>
    );
  }
  const valid = emailAddressRequestSchema.safeParse({ local_part: name }).success;
  return (
    <section className={box}>
      <label className="block">
        {t("emailAddress.label")}
        <input dir="ltr" value={name} maxLength={63} autoCapitalize="none" autoCorrect="off" onChange={(e) => { setName(e.target.value.toLowerCase()); setConfirming(false); create.reset(); }} className="mt-1 min-h-11 w-full rounded border border-slate-300 px-3" />
      </label>
      <p className="mt-2 text-slate-600">{t("emailAddress.rules")}</p>
      {create.isError && <p role="alert" className="mt-2 text-red-700">{errorMessage(create.error)}</p>}
      {confirming && <p className="mt-3 rounded bg-amber-50 p-3 text-amber-900">{t("emailAddress.permanent", { name })}</p>}
      <button type="button" disabled={!valid || create.isPending} onClick={() => (confirming ? create.mutate({ shopId, localPart: name }) : setConfirming(true))} className="mt-4 min-h-11 w-full rounded bg-slate-900 px-3 text-white disabled:opacity-50">
        {confirming ? t("emailAddress.confirm") : t("emailAddress.create")}
      </button>
    </section>
  );
}
