"use client";

import { useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";

/** Phase 299: times three calls to /health from this device. No database and no sign-in there, so it is the road and the server only. */
export function SpeedCheck() {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<number[] | "failed" | null>(null);
  const run = async () => {
    setBusy(true);
    setResult(null);
    try {
      const times: number[] = [];
      for (let i = 0; i < 3; i++) {
        const start = performance.now();
        const res = await fetch(`${API}/health`, { cache: "no-store" });
        if (!res.ok) throw new Error("health");
        times.push(Math.round(performance.now() - start));
      }
      setResult(times);
    } catch {
      setResult("failed");
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="rounded-2xl border border-slate-200 p-4 text-sm">
      <button type="button" disabled={busy} onClick={() => void run()} className="min-h-11 rounded border border-slate-300 px-3 disabled:opacity-50">
        {t("adminHome.speed")}
      </button>
      {result === "failed" && <p role="alert" className="mt-2 text-red-700">{t("adminHome.speedFailed")}</p>}
      {Array.isArray(result) && <p role="status" dir="ltr" className="mt-2">{result.map((ms) => `${ms} ms`).join(" · ")}</p>}
    </section>
  );
}
