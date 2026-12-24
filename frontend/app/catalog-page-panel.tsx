"use client";

import type { ShopMembership } from "@chatdukan/shared";
import { useActiveShop, useCatalogPage, useSetCatalogPage } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";

const button = "self-start rounded bg-slate-900 px-3 py-1 text-white disabled:opacity-50";
const plainButton = "self-start rounded border border-slate-300 px-3 py-1 disabled:opacity-50";

/** The switch for the public catalog page. Reading needs catalog.read, changing needs catalog.write (the server decides). */
export function CatalogPagePanel() {
  const { activeShop } = useActiveShop();
  if (!activeShop || !activeShop.permissions.includes("catalog.read")) return null;
  return (
    <CatalogPage shop={activeShop} canChange={activeShop.permissions.includes("catalog.write")} />
  );
}

function CatalogPage({ shop, canChange }: { shop: ShopMembership; canChange: boolean }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const state = useCatalogPage(shop.id);
  const set = useSetCatalogPage(shop.id);
  const [understood, setUnderstood] = useState(false);
  const [copied, setCopied] = useState(false);

  if (state.isPending) return <p className="mt-6 text-sm">{t("catalogPage.loading")}</p>;
  if (state.isError)
    return (
      <p role="alert" className="mt-6 text-sm text-red-700">
        {errorMessage(state.error)}
      </p>
    );

  const { enabled, slug, can_enable } = state.data;
  // The link is built from where this page is open, so it points at the same site the visitor will use.
  const link = `${window.location.origin}/c/${slug}`;

  return (
    <section className="mt-6 flex flex-col gap-3 text-sm">
      <p className="text-slate-600">{t("catalogPage.intro")}</p>
      <p className="font-medium">
        {enabled ? t("catalogPage.statusOn") : t("catalogPage.statusOff")}
      </p>

      {enabled && (
        <div className="flex flex-col gap-2">
          <label className="flex flex-col gap-1">
            {t("catalogPage.link")}
            <input
              readOnly
              value={link}
              dir="ltr"
              className="rounded border border-slate-300 px-2 py-1"
              onFocus={(e) => e.currentTarget.select()}
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={plainButton}
              onClick={() => {
                void navigator.clipboard.writeText(link).then(() => setCopied(true));
              }}
            >
              {t("catalogPage.copy")}
            </button>
            <a href={link} target="_blank" rel="noopener noreferrer" className={plainButton}>
              {t("catalogPage.open")}
            </a>
          </div>
          {copied && <p role="status">{t("catalogPage.copied")}</p>}
        </div>
      )}

      <p className="text-slate-600">{t("catalogPage.visible")}</p>

      {canChange && !enabled && (
        <>
          {!can_enable && <p>{t("catalogPage.notReady")}</p>}
          {can_enable && (
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                checked={understood}
                onChange={(e) => setUnderstood(e.target.checked)}
                className="mt-1"
              />
              {t("catalogPage.confirmOn")}
            </label>
          )}
          <button
            type="button"
            className={button}
            disabled={!can_enable || !understood || set.isPending}
            onClick={() => set.mutate({ enabled: true }, { onSuccess: () => setUnderstood(false) })}
          >
            {set.isPending ? t("catalogPage.working") : t("catalogPage.turnOn")}
          </button>
        </>
      )}

      {canChange && enabled && (
        <>
          <button
            type="button"
            className={plainButton}
            disabled={set.isPending}
            onClick={() => set.mutate({ enabled: false })}
          >
            {set.isPending ? t("catalogPage.working") : t("catalogPage.turnOff")}
          </button>
          <p className="text-xs text-slate-500">{t("catalogPage.cacheNote")}</p>
        </>
      )}

      {set.isError && (
        <p role="alert" className="text-red-700">
          {errorMessage(set.error)}
        </p>
      )}
      {set.isSuccess && (
        <p role="status">{enabled ? t("catalogPage.nowOn") : t("catalogPage.nowOff")}</p>
      )}
    </section>
  );
}
