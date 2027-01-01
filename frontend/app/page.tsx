"use client";

import { DASHBOARD_ROOT, LAUNCH_PRICES, PRODUCT_NAME } from "@chatdukan/shared";
import { useAuth } from "@chatdukan/shared/hooks";
import { useTranslation } from "@chatdukan/shared/i18n";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { AuthForm } from "./auth-form";
import { CountryList } from "./country-list";
import { LanguageSwitcher } from "./language-switcher";
import { ThemeButton } from "./theme-button";

const FEATURES = ["chat", "orders", "delivery", "cashflow", "ai", "languages"] as const;
const STEPS = ["one", "two", "three"] as const;
const card = "rounded-2xl border border-slate-200 p-4";
const cta = "rounded-xl bg-slate-900 px-5 py-3 text-center font-semibold text-white";

/** The landing page (phase 293): what the product does, then sign in or sign up on the same page. */
export default function HomePage() {
  const { t } = useTranslation();
  const { status } = useAuth();
  const router = useRouter();

  // A signed-in person goes straight to the dashboard (phase 12).
  useEffect(() => {
    if (status === "signedIn") router.replace(DASHBOARD_ROOT);
  }, [status, router]);

  return (
    <main className="mx-auto flex max-w-xl flex-col gap-10 p-6 text-start">
      <header className="flex items-center justify-between gap-2">
        <strong>{PRODUCT_NAME}</strong>
        <div className="flex items-center gap-2">
          <ThemeButton />
          <a href="#start" className="rounded-lg border border-slate-300 px-3 py-1 text-sm">{t("landing.signIn")}</a>
        </div>
      </header>

      <section className="flex flex-col gap-4">
        <h1 className="text-4xl font-semibold leading-tight">{t("landing.headline")}</h1>
        <p className="text-slate-600">{t("landing.sub")}</p>
        <a href="#start" className={cta}>{t("landing.start")}</a>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-2xl font-semibold">{t("landing.featuresTitle")}</h2>
        <ul className="grid gap-3 sm:grid-cols-2">
          {FEATURES.map((f) => (
            <li key={f} className={card}>
              <h3 className="font-semibold">{t(`landing.feature.${f}.title`)}</h3>
              <p className="mt-1 text-sm text-slate-600">{t(`landing.feature.${f}.text`)}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-2xl font-semibold">{t("landing.stepsTitle")}</h2>
        <ol className="flex flex-col gap-3">
          {STEPS.map((s, i) => (
            <li key={s} className={`${card} flex gap-3`}>
              <strong aria-hidden="true">{i + 1}</strong>
              <span className="text-sm">{t(`landing.step.${s}`)}</span>
            </li>
          ))}
        </ol>
      </section>

      <section className={`${card} flex flex-col gap-2`}>
        <h2 className="text-xl font-semibold">{t("landing.plansTitle")}</h2>
        <ul className="grid gap-3 sm:grid-cols-2">
          {LAUNCH_PRICES.map((p) => (
            <li key={p.code} className="flex flex-col gap-1 rounded-xl border border-slate-200 p-3">
              <h3 className="font-semibold">{t(`landing.plan.${p.code}.name`)}</h3>
              <p>
                <strong className="text-2xl" dir="ltr">${p.usd}</strong> <span className="text-sm text-slate-500">{t("landing.perMonth")}</span>
              </p>
              <p className="text-sm text-slate-600">{t(`landing.plan.${p.code}.text`)}</p>
            </li>
          ))}
        </ul>
        <p className="text-sm text-slate-600">{t("landing.plansText")}</p>
      </section>

      <section id="start" className="flex flex-col gap-2">
        <h2 className="text-2xl font-semibold">{t("landing.startTitle")}</h2>
        {status === "signedOut" ? <AuthForm google /> : <p className="text-sm">{t("auth.loading")}</p>}
      </section>

      <footer className="flex flex-col gap-3 border-t border-slate-200 pt-4 text-sm">
        <LanguageSwitcher />
        <details>
          <summary>{t("countries.title")}</summary>
          <CountryList />
        </details>
        <p className="flex gap-4" lang="en" dir="ltr">
          <Link className="underline" href="/privacy">Privacy Policy</Link>
          <Link className="underline" href="/terms">Terms and Conditions</Link>
        </p>
      </footer>
    </main>
  );
}
