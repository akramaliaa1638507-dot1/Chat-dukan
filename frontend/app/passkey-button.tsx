"use client";

import { useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import { registerPasskey, signInWithPasskey } from "../lib/supabase-auth";

export function PasskeyButton({ add = false }: { add?: boolean }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<"ok" | "fail" | null>(null);
  async function run() {
    setBusy(true);
    setResult(null);
    try {
      await (add ? registerPasskey() : signInWithPasskey());
      setResult("ok");
    } catch {
      setResult("fail");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mt-3">
      <button type="button" disabled={busy} onClick={() => void run()} className="w-full rounded-xl border border-slate-300 px-4 py-3 text-sm font-semibold">
        {t(add ? "appNav.passkeyAdd" : "appNav.passkeySignIn")}
      </button>
      {result === "fail" && <p role="alert" className="mt-1 text-sm text-red-700">{t("appNav.passkeyFail")}</p>}
      {result === "ok" && add && <p role="status" className="mt-1 text-sm">{t("appNav.passkeyAdded")}</p>}
    </div>
  );
}
