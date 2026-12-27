"use client";

import { DASHBOARD_ROOT } from "@chatdukan/shared";
import { useActiveShop, useCompleteShopify } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { ShopifyGate } from "../gate";
import { rememberedShop } from "../pending-shop";

function Finish() {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const router = useRouter();
  const { activeShop, isLoading } = useActiveShop();
  const { mutate, error, isError } = useCompleteShopify();
  const sent = useRef(false);

  useEffect(() => {
    // The code from Shopify works once, so it is sent once.
    if (sent.current || isLoading) return;
    const shopId = rememberedShop() ?? activeShop?.id;
    if (!shopId) return;
    sent.current = true;
    mutate({ shopId, query: window.location.search.slice(1) }, { onSuccess: () => router.replace(`${DASHBOARD_ROOT}/shopify`) });
  }, [isLoading, activeShop, mutate, router]);

  if (isError) {
    return (
      <section className="rounded border border-slate-200 p-4 text-sm">
        <p role="alert" className="text-red-700">{errorMessage(error)}</p>
        <p className="mt-3 text-slate-600">{t("shopify.openFromShopify")}</p>
        <Link href={`${DASHBOARD_ROOT}/shopify`} className="mt-3 inline-block underline">{t("shopify.title")}</Link>
      </section>
    );
  }
  return <p className="text-sm">{t("shopify.connecting")}</p>;
}

/** Redirect URL of the Shopify app (docs/17). */
export default function ShopifyCallbackPage() {
  return (
    <ShopifyGate>
      <Finish />
    </ShopifyGate>
  );
}
