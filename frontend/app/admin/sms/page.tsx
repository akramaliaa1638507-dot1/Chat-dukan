"use client";

import { useAdminSms, useSetAdminSmsApproval } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";

/** Phase 217: our team approves the shop name that goes out in order SMS. */
export default function AdminSmsPage() {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const list = useAdminSms();
  const set = useSetAdminSmsApproval();
  return (
    <div className="text-sm">
      <h1 className="text-2xl font-semibold">{t("sms.adminTitle")}</h1>
      {list.isPending && <p className="mt-4">{t("sms.loading")}</p>}
      {list.isError && <p role="alert" className="mt-4 text-red-700">{errorMessage(list.error)}</p>}
      {set.isError && <p role="alert" className="mt-4 text-red-700">{errorMessage(set.error)}</p>}
      {list.data?.shops.length === 0 && <p className="mt-4">{t("sms.adminEmpty")}</p>}
      <ul className="mt-4 space-y-3">
        {list.data?.shops.map((s) => (
          <li key={s.shop_id} className="rounded border border-slate-200 p-4">
            <p className="font-semibold">{s.shop_name}</p>
            <button type="button" disabled={set.isPending} onClick={() => set.mutate({ shop_id: s.shop_id, shop_name: s.shop_name, approved: !s.approved })} className="mt-3 min-h-11 rounded border border-slate-300 px-3 disabled:opacity-50">
              {s.approved ? t("sms.adminRevoke") : t("sms.adminApprove")}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
