"use client";

import { useTranslation } from "@chatdukan/shared/i18n";
import Link from "next/link";
import Script from "next/script";

type PaddleJs = {
  Environment: { set(name: "sandbox"): void };
  Initialize(options: { token: string; checkout: { settings: { successUrl: string } } }): void;
};

/**
 * Phase 236: Paddle's "default payment link" (set it to <web address>/pay). Paddle.js opens the payment window by itself
 * when the address has ?_ptxn=. Card details never touch our code. The client token is public by design; test_ = sandbox.
 */
export default function PayPage() {
  const { t } = useTranslation();
  const token = process.env.NEXT_PUBLIC_PADDLE_CLIENT_TOKEN;
  const start = () => {
    const paddle = (window as unknown as { Paddle?: PaddleJs }).Paddle;
    if (!paddle || !token) return;
    if (token.startsWith("test_")) paddle.Environment.set("sandbox");
    paddle.Initialize({ token, checkout: { settings: { successUrl: `${window.location.origin}/dashboard/billing` } } });
  };
  return (
    <main className="mx-auto max-w-xl p-8">
      <h1 className="text-2xl font-semibold">{t("billing.payTitle")}</h1>
      <p className="mt-2 text-sm">{token ? t("billing.payHelp") : t("billing.payMissing")}</p>
      <Link className="mt-4 block text-sm underline" href="/dashboard/billing">{t("billing.payBack")}</Link>
      {token && <Script src="https://cdn.paddle.com/paddle/v2/paddle.js" onReady={start} />}
    </main>
  );
}
