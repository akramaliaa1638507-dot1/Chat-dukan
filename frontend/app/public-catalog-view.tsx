"use client";

import { PUBLIC_CATALOG_LIMITS, formatMoney } from "@chatdukan/shared";
import type { PublicCatalogPage, PublicVariant } from "@chatdukan/shared";
import { usePublicCatalog } from "@chatdukan/shared/hooks";
import { I18nProvider, useLanguage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import { LanguageSwitcher } from "./language-switcher";

const chip = "rounded-full border px-3 py-1 text-sm";

/**
 * The public catalog of one shop, for a visitor with no account (docs/02 section 34). The slug comes from the link. Everything on
 * screen comes from the allow list answer of the API: a name, a price, a unit, in stock or not.
 */
export function PublicCatalog({ slug }: { slug: string }) {
  const [category, setCategory] = useState<string | undefined>(undefined);
  const [offset, setOffset] = useState(0);
  const { t } = useTranslation();
  const query = usePublicCatalog(slug, {
    ...(category ? { category } : {}),
    limit: PUBLIC_CATALOG_LIMITS.pageSize,
    offset,
  });

  if (query.isPending) return <p className="p-4 text-sm">{t("publicCatalog.loading")}</p>;
  if (query.isError || !query.data) {
    // Unknown slug, page turned off, suspended shop and a network problem all look the same here: one calm text.
    return (
      <main className="mx-auto max-w-xl p-4 text-sm">
        <h1 className="text-xl font-semibold">{t("publicCatalog.notAvailable")}</h1>
        <p className="mt-2 text-slate-600">{t("publicCatalog.notAvailableHint")}</p>
        <button
          type="button"
          onClick={() => void query.refetch()}
          className="mt-4 rounded border border-slate-300 px-3 py-1"
        >
          {t("publicCatalog.tryAgain")}
        </button>
      </main>
    );
  }

  // The page speaks the shop's language; the visitor can still switch between the supported languages.
  return (
    <I18nProvider initialLanguage={query.data.shop.language}>
      <CatalogBody
        data={query.data}
        category={category}
        onCategory={(key) => {
          setCategory(key);
          setOffset(0);
        }}
        onOffset={setOffset}
      />
    </I18nProvider>
  );
}

function CatalogBody(props: {
  data: PublicCatalogPage;
  category: string | undefined;
  onCategory: (key: string | undefined) => void;
  onOffset: (offset: number) => void;
}) {
  const { data, category } = props;
  const { t } = useTranslation();
  const { language, dir } = useLanguage();
  const pages = Math.max(1, Math.ceil(data.total / data.limit));
  const page = Math.floor(data.offset / data.limit) + 1;

  return (
    <main dir={dir} lang={language} className="mx-auto max-w-xl p-4 text-sm">
      <h1 className="text-2xl font-semibold">{data.shop.name}</h1>

      {data.categories.length > 1 && (
        <nav aria-label={t("publicCatalog.categories")} className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            aria-pressed={category === undefined}
            onClick={() => props.onCategory(undefined)}
            className={`${chip} ${category === undefined ? "border-slate-900 bg-slate-900 text-white" : "border-slate-300"}`}
          >
            {t("publicCatalog.allCategories")}
          </button>
          {data.categories.map((c) => (
            <button
              key={c.key}
              type="button"
              aria-pressed={category === c.key}
              onClick={() => props.onCategory(c.key)}
              className={`${chip} ${category === c.key ? "border-slate-900 bg-slate-900 text-white" : "border-slate-300"}`}
            >
              {c.label}
            </button>
          ))}
        </nav>
      )}

      {data.products.length === 0 && (
        <p className="mt-6 text-slate-600">{t("publicCatalog.empty")}</p>
      )}

      <ul className="mt-4 flex flex-col gap-3">
        {data.products.map((p) => (
          <li key={p.id} className="rounded border border-slate-200 p-3">
            <h2 className="text-base font-medium">{p.name}</h2>
            <p className="text-xs text-slate-500">{p.category_label}</p>
            {p.description && (
              <p className="mt-1 whitespace-pre-line text-slate-700">{p.description}</p>
            )}
            <ul className="mt-2 flex flex-col gap-2">
              {p.variants.map((v) => (
                <VariantRow key={v.id} variant={v} currency={data.shop.currency} />
              ))}
            </ul>
          </li>
        ))}
      </ul>

      {pages > 1 && (
        <div className="mt-4 flex items-center justify-between gap-3">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => props.onOffset(Math.max(0, data.offset - data.limit))}
            className="rounded border border-slate-300 px-3 py-1 disabled:opacity-50"
          >
            {t("publicCatalog.previous")}
          </button>
          <span>{t("publicCatalog.pageOf", { page, pages })}</span>
          <button
            type="button"
            disabled={page >= pages}
            onClick={() => props.onOffset(data.offset + data.limit)}
            className="rounded border border-slate-300 px-3 py-1 disabled:opacity-50"
          >
            {t("publicCatalog.next")}
          </button>
        </div>
      )}

      <LanguageSwitcher />
    </main>
  );
}

function priceText(variant: PublicVariant, currency: string, locale: string): string {
  try {
    return formatMoney({ amount_minor: variant.price_minor, currency }, locale);
  } catch {
    return `${variant.price_minor / 100} ${currency}`; // a currency the app does not know: show the plain number, never crash the page
  }
}

function VariantRow({ variant, currency }: { variant: PublicVariant; currency: string }) {
  const { t, i18n } = useTranslation();
  return (
    <li className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <span>
        {variant.name}
        {variant.min_quantity > 1 && (
          <span className="ms-2 text-xs text-slate-500">
            {t("publicCatalog.minimum", {
              quantity: variant.min_quantity,
              unit: variant.unit_name,
            })}
          </span>
        )}
      </span>
      <span className="font-medium">
        {priceText(variant, currency, i18n.language)}{" "}
        <span className="text-xs font-normal text-slate-500">
          {t("publicCatalog.perUnit", { unit: variant.unit_name })}
        </span>
      </span>
      <span className={variant.in_stock ? "text-xs text-green-700" : "text-xs text-slate-500"}>
        {variant.in_stock ? t("publicCatalog.inStock") : t("publicCatalog.outOfStock")}
      </span>
    </li>
  );
}
