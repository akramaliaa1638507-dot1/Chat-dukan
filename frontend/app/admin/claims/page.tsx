"use client";

import type { AdminClaimList } from "@chatdukan/shared";
import { useAdminClaims, useDecideAdminClaim } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";

const METHODS = { easypaisa: "billing.methodEasypaisa", jazzcash: "billing.methodJazzcash", bank: "billing.methodBank" } as const;
const STATUS = { pending: "billing.claimPending", approved: "billing.claimApproved", rejected: "billing.claimRejected" } as const;

/** Phase 240: our team checks fee payments. Who may do this is decided by the database, not by this screen. */
export default function AdminClaimsPage() {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const list = useAdminClaims();
  return (
    <div className="text-sm">
      <h1 className="text-2xl font-semibold">{t("billing.adminTitle")}</h1>
      {list.isPending && <p className="mt-4">{t("billing.loading")}</p>}
      {list.isError && <p role="alert" className="mt-4 text-red-700">{errorMessage(list.error)}</p>}
      {list.data?.claims.length === 0 && <p className="mt-4">{t("billing.adminEmpty")}</p>}
      <ul className="mt-4 space-y-3">
        {list.data?.claims.map((c) => <Claim key={c.id} claim={c} />)}
      </ul>
    </div>
  );
}

function Claim({ claim: c }: { claim: AdminClaimList["claims"][number] }) {
  const { t, i18n } = useTranslation();
  const errorMessage = useErrorMessage();
  const decide = useDecideAdminClaim();
  const [note, setNote] = useState("");
  const [seen, setSeen] = useState(false);
  const button = "min-h-11 rounded border border-slate-300 px-3 disabled:opacity-50";
  const send = (approve: boolean) => decide.mutate({ claim_id: c.id, approve, note: note.trim() });
  return (
    <li className="rounded border border-slate-200 p-4">
      <p className="font-semibold">{c.shop_name}</p>
      <p className="mt-1">{t("billing.plan", { name: c.plan_code ?? c.pack_code ?? "" })} · {t(STATUS[c.status])}</p>
      <p>{t(METHODS[c.method])} · <span dir="ltr">{c.reference}</span> · PKR {c.amount_pkr} · {new Date(c.submitted_at).toLocaleString(i18n.language)}</p>
      {c.pkr_per_usd_micro != null && <p dir="ltr">1 USD = PKR {c.pkr_per_usd_micro / 1_000_000}</p>}
      {c.note && <p className="mt-1">{c.note}</p>}
      {c.status === "pending" && (
        <>
          <label className="mt-3 block">{t("billing.adminNote")}
            <input className="mt-1 block w-full rounded border border-slate-300 p-2" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <label className="mt-3 flex items-center gap-2">
            <input type="checkbox" checked={seen} onChange={(e) => setSeen(e.target.checked)} />
            {t("billing.adminSeen")}
          </label>
          <div className="mt-3 flex gap-3">
            <button type="button" className={button} disabled={decide.isPending || !seen || note.trim() === ""} onClick={() => send(true)}>{t("billing.adminApprove")}</button>
            <button type="button" className={button} disabled={decide.isPending || note.trim() === ""} onClick={() => send(false)}>{t("billing.adminReject")}</button>
          </div>
          {decide.error && <p role="alert" className="mt-3 text-red-700">{errorMessage(decide.error)}</p>}
        </>
      )}
    </li>
  );
}
