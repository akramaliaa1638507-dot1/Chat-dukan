"use client";

import type { ShopMembership } from "@chatdukan/shared";
import { useCashflowApiKeys, useCreateCashflowApiKey, useRevokeCashflowApiKey } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";

const input = "rounded border border-slate-300 px-2 py-1";
const button = "self-start rounded bg-slate-900 px-3 py-1 text-white disabled:opacity-50";

/** API keys (phase 282). The secret is shown once, right after it is made. */
export function CashflowApiKeys({ shop }: { shop: ShopMembership }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const keys = useCashflowApiKeys(shop.id);
  const create = useCreateCashflowApiKey(shop.id);
  const revoke = useRevokeCashflowApiKey(shop.id);
  const [name, setName] = useState("");
  const [canWrite, setCanWrite] = useState(false);
  const failure = keys.error ?? create.error ?? revoke.error;

  return (
    <section className="mt-6 flex flex-col gap-2 text-sm">
      <h2 className="text-lg font-semibold">{t("cashflow.apiKeys")}</h2>
      {failure && <p role="alert" className="text-red-700">{errorMessage(failure)}</p>}
      <input className={input} value={name} onChange={(e) => setName(e.target.value)} placeholder={t("cashflow.keyName")} />
      <label className="flex gap-2"><input type="checkbox" checked={canWrite} onChange={(e) => setCanWrite(e.target.checked)} />{t("cashflow.keyCanWrite")}</label>
      <button type="button" className={button} disabled={!name.trim() || create.isPending} onClick={() => create.mutate({ name: name.trim(), can_write: canWrite }, { onSuccess: () => setName("") })}>
        {t("cashflow.makeKey")}
      </button>
      {create.data && (
        <p className="rounded bg-slate-100 p-2">
          {t("cashflow.keyOnce")} <code dir="ltr" className="break-all">{create.data.secret}</code>
        </p>
      )}
      <ul className="flex flex-col gap-1">
        {keys.data?.keys.map((k) => (
          <li key={k.id} className="flex flex-wrap gap-2">
            <span>{k.name}</span>
            {k.revoked_at ? (
              <span className="text-slate-500">{t("cashflow.revoked")}</span>
            ) : (
              <button type="button" className="underline" disabled={revoke.isPending} onClick={() => revoke.mutate({ id: k.id })}>{t("cashflow.revoke")}</button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
