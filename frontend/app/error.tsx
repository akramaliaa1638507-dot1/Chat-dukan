"use client";

import { clientErrorReporting } from "@chatdukan/shared";
import { useEffect } from "react";

/** Phase 257. Both languages are written here: this screen must work even when the translation setup is what broke. */
export default function ErrorScreen({ error, reset }: { error: Error; reset: () => void }) {
  useEffect(() => clientErrorReporting.report(error), [error]);
  return (
    <main className="mx-auto max-w-md p-8 text-center">
      <p className="font-semibold">Something went wrong.</p>
      <p className="mt-1" lang="ur" dir="rtl">کچھ غلط ہو گیا۔</p>
      <button type="button" className="mt-4 min-h-11 rounded border border-slate-300 px-4" onClick={reset}>
        Try again / دوبارہ کوشش کریں
      </button>
    </main>
  );
}
