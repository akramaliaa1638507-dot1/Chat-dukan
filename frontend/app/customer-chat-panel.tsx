"use client";

import { canManageAssistant } from "@chatdukan/shared";
import { useActiveShop, useCustomerChat } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";

/** Phase 264: switch AI replies to customers on or off. Only for people with ai.manage. */
export function CustomerChatPanel() {
  const { activeShop } = useActiveShop();
  if (!activeShop || activeShop.status === "onboarding" || !canManageAssistant(activeShop.permissions)) return null;
  return <Switch shopId={activeShop.id} />;
}

function Switch({ shopId }: { shopId: string }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const { query, save } = useCustomerChat(shopId);
  const failure = query.error ?? save.error;
  return (
    <section className="mt-6 flex flex-col gap-2 text-sm">
      <h2 className="text-lg font-semibold">{t("customerChat.title")}</h2>
      <p>{t("customerChat.intro")}</p>
      {query.isPending && <p>{t("customerChat.loading")}</p>}
      {failure && <p role="alert" className="text-red-700">{errorMessage(failure)}</p>}
      {query.data && !query.data.budget_set && <p role="status" className="rounded border border-amber-300 bg-amber-50 p-2">{t("customerChat.noBudget")}</p>}
      {query.data && (
        <div className="flex items-center gap-3">
          <span className="font-medium">{t(query.data.enabled ? "customerChat.on" : "customerChat.off")}</span>
          <button type="button" className="rounded bg-slate-900 px-3 py-1 text-white disabled:opacity-50" disabled={save.isPending} onClick={() => save.mutate(!query.data.enabled)}>
            {t(query.data.enabled ? "customerChat.turnOff" : "customerChat.turnOn")}
          </button>
        </div>
      )}
    </section>
  );
}
