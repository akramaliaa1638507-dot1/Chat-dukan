"use client";

import {
  attributesFromTexts,
  emptyVariantDraft,
  formatMoney,
  labelFor,
  priceRangeText,
  productDraftToRequest,
  variantDraftToInput,
  variantDraftToPatch,
  variantToDraft,
} from "@chatdukan/shared";
import type {
  AttributeDef,
  CatalogUnit,
  Product,
  ProductDraft,
  ShopMembership,
  Variant,
  VariantDraft,
} from "@chatdukan/shared";
import {
  useActiveShop,
  useAddVariant,
  useCatalogUnits,
  useCategories,
  useCategory,
  useCreateProduct,
  useProduct,
  useProducts,
  useUpdateProduct,
  useUpdateVariant,
} from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";

const input = "rounded border border-slate-300 px-2 py-1";
const button = "self-start rounded bg-slate-900 px-3 py-1 text-white disabled:opacity-50";
const plainButton = "self-start rounded border border-slate-300 px-3 py-1 disabled:opacity-50";

/** Products and variants for people with catalog.read. Changing needs catalog.write (the server decides; hiding is a convenience). */
export function ProductsPanel() {
  const { activeShop } = useActiveShop();
  if (
    !activeShop ||
    activeShop.status === "onboarding" ||
    !activeShop.permissions.includes("catalog.read")
  )
    return null;
  return <Products shop={activeShop} canWrite={activeShop.permissions.includes("catalog.write")} />;
}

function Products({ shop, canWrite }: { shop: ShopMembership; canWrite: boolean }) {
  const [view, setView] = useState<
    { kind: "list" } | { kind: "new" } | { kind: "one"; id: string }
  >({ kind: "list" });
  if (view.kind === "new")
    return (
      <NewProduct
        shop={shop}
        onDone={(id) => setView({ kind: "one", id })}
        onCancel={() => setView({ kind: "list" })}
      />
    );
  if (view.kind === "one")
    return (
      <ProductDetail
        shop={shop}
        id={view.id}
        canWrite={canWrite}
        onBack={() => setView({ kind: "list" })}
      />
    );
  return (
    <ProductList
      shop={shop}
      canWrite={canWrite}
      onNew={() => setView({ kind: "new" })}
      onOpen={(id) => setView({ kind: "one", id })}
    />
  );
}

function ProductList({
  shop,
  canWrite,
  onNew,
  onOpen,
}: {
  shop: ShopMembership;
  canWrite: boolean;
  onNew: () => void;
  onOpen: (id: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const errorMessage = useErrorMessage();
  const [offset, setOffset] = useState(0);
  const list = useProducts(shop.id, { limit: 50, offset });
  return (
    <section className="mt-6 flex flex-col gap-3 text-sm">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">{t("products.title")}</h2>
        {canWrite && (
          <div className="flex gap-2">
            <a href="/dashboard/products/import" className={plainButton}>
              {t("products.importFromFile")}
            </a>
            <button type="button" onClick={onNew} className={button}>
              {t("products.newProduct")}
            </button>
          </div>
        )}
      </div>
      {list.isPending && <p>{t("products.loading")}</p>}
      {list.isError && (
        <p role="alert" className="text-red-700">
          {errorMessage(list.error)}
        </p>
      )}
      {list.data && list.data.products.length === 0 && (
        <p className="text-slate-600">{t("products.empty")}</p>
      )}
      <ul className="flex flex-col divide-y divide-slate-200 rounded border border-slate-200">
        {list.data?.products.map((p) => (
          <li key={p.id}>
            <button
              type="button"
              onClick={() => onOpen(p.id)}
              className="flex w-full flex-col gap-1 p-3 text-start"
            >
              <span className="font-medium">{p.name}</span>
              <span className="text-slate-600">
                {t(`products.statuses.${p.status}`)} ·{" "}
                {t("products.variantsCount", { count: p.active_variant_count })}{" "}
                {priceRangeText(p, i18n.language) && `· ${priceRangeText(p, i18n.language)}`}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {list.data && list.data.total > list.data.limit && (
        <div className="flex gap-2">
          <button
            type="button"
            disabled={offset === 0}
            onClick={() => setOffset(Math.max(0, offset - 50))}
            className={plainButton}
          >
            ‹
          </button>
          <button
            type="button"
            disabled={offset + 50 >= list.data.total}
            onClick={() => setOffset(offset + 50)}
            className={plainButton}
          >
            ›
          </button>
        </div>
      )}
    </section>
  );
}

/** One box per attribute of the category, drawn from the definitions (so a new category needs no new screen). */
function AttributeFields({
  defs,
  level,
  texts,
  setTexts,
}: {
  defs: AttributeDef[];
  level: "product" | "variant";
  texts: Record<string, string>;
  setTexts: (v: Record<string, string>) => void;
}) {
  const { t, i18n } = useTranslation();
  return (
    <>
      {defs
        .filter((d) => d.level === level)
        .map((d) => {
          const label = `${labelFor(d.labels, i18n.language, d.key)}${d.required ? ` (${t("products.fields.required")})` : ""}`;
          const set = (v: string) => setTexts({ ...texts, [d.key]: v });
          const value = texts[d.key] ?? "";
          return (
            <label key={d.key} className="flex flex-col gap-1">
              {label}
              {d.value_type === "enum" || d.value_type === "boolean" ? (
                <select value={value} onChange={(e) => set(e.target.value)} className={input}>
                  <option value="">{t("products.fields.choose")}</option>
                  {(d.value_type === "enum"
                    ? (d.constraints.options ?? [])
                    : ["true", "false"]
                  ).map((o) => (
                    <option key={o} value={o}>
                      {d.value_type === "boolean"
                        ? t(o === "true" ? "products.fields.yes" : "products.fields.no")
                        : o}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  value={value}
                  type={d.value_type === "date" ? "date" : "text"}
                  inputMode={
                    d.value_type === "integer"
                      ? "numeric"
                      : d.value_type === "decimal"
                        ? "decimal"
                        : undefined
                  }
                  onChange={(e) => set(e.target.value)}
                  className={input}
                />
              )}
            </label>
          );
        })}
    </>
  );
}

function VariantFields({
  defs,
  units,
  draft,
  setDraft,
  currency,
}: {
  defs: AttributeDef[];
  units: CatalogUnit[];
  draft: VariantDraft;
  setDraft: (d: VariantDraft) => void;
  currency: string;
}) {
  const { t } = useTranslation();
  const unit = units.find((u) => u.code === draft.unitCode);
  return (
    <div className="flex flex-col gap-2">
      <label className="flex flex-col gap-1">
        {t("products.fields.variantName")}
        <input
          value={draft.name}
          maxLength={120}
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          className={input}
        />
      </label>
      <label className="flex flex-col gap-1">
        {t("products.fields.unit")}
        <select
          value={draft.unitCode}
          onChange={(e) =>
            setDraft({
              ...draft,
              unitCode: e.target.value,
              ...(units.find((u) => u.code === e.target.value)?.allows_fraction
                ? {}
                : { stepText: "1", minText: "1" }),
            })
          }
          className={input}
        >
          {units.map((u) => (
            <option key={u.code} value={u.code}>
              {u.name}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1">
        {t("products.fields.price", { unit: unit?.name ?? draft.unitCode, currency })}
        <input
          value={draft.priceText}
          inputMode="decimal"
          onChange={(e) => setDraft({ ...draft, priceText: e.target.value })}
          className={input}
        />
      </label>
      {unit?.allows_fraction && (
        <>
          <label className="flex flex-col gap-1">
            {t("products.fields.step")}
            <input
              value={draft.stepText}
              inputMode="decimal"
              onChange={(e) => setDraft({ ...draft, stepText: e.target.value })}
              className={input}
            />
          </label>
          <label className="flex flex-col gap-1">
            {t("products.fields.min")}
            <input
              value={draft.minText}
              inputMode="decimal"
              onChange={(e) => setDraft({ ...draft, minText: e.target.value })}
              className={input}
            />
          </label>
        </>
      )}
      <label className="flex flex-col gap-1">
        {t("products.fields.sku")}
        <input
          value={draft.sku}
          maxLength={64}
          onChange={(e) => setDraft({ ...draft, sku: e.target.value })}
          className={input}
        />
      </label>
      <AttributeFields
        defs={defs}
        level="variant"
        texts={draft.attributes}
        setTexts={(attributes) => setDraft({ ...draft, attributes })}
      />
    </div>
  );
}

function NewProduct({
  shop,
  onDone,
  onCancel,
}: {
  shop: ShopMembership;
  onDone: (id: string) => void;
  onCancel: () => void;
}) {
  const { t, i18n } = useTranslation();
  const errorMessage = useErrorMessage();
  const create = useCreateProduct(shop.id);
  const units = useCatalogUnits();
  const categories = useCategories({ limit: 100 });
  const [draft, setDraft] = useState<ProductDraft>({
    name: "",
    description: "",
    categoryKey: "general",
    status: "active",
    attributes: {},
    variants: [emptyVariantDraft("piece")],
  });
  const category = useCategory(draft.categoryKey);
  const [problem, setProblem] = useState<string | null>(null);
  const defs = category.data?.attributes ?? [];

  function chooseCategory(key: string) {
    const c = categories.data?.categories.find((x) => x.key === key);
    setDraft({
      ...draft,
      categoryKey: key,
      attributes: {},
      variants: draft.variants.map((v) => ({
        ...emptyVariantDraft(c?.default_unit ?? "piece"),
        name: v.name,
        sku: v.sku,
        priceText: v.priceText,
      })),
    });
  }

  function submit() {
    const r = productDraftToRequest(draft, defs, shop.default_currency);
    if (!r.ok) {
      setProblem(t("products.fieldProblem", { field: r.field }));
      return;
    }
    setProblem(null);
    create.mutate(r.value, { onSuccess: (p) => onDone((p as Product).id) });
  }

  if (!units.data || !categories.data || (category.isPending && !category.data))
    return <p className="mt-6 text-sm">{t("products.loading")}</p>;
  const selected = categories.data.categories.find((c) => c.key === draft.categoryKey);
  return (
    <section className="mt-6 flex flex-col gap-3 text-sm">
      <h2 className="text-lg font-semibold">{t("products.newProduct")}</h2>
      <label className="flex flex-col gap-1">
        {t("products.fields.category")}
        <select
          value={draft.categoryKey}
          onChange={(e) => chooseCategory(e.target.value)}
          className={input}
        >
          {categories.data.categories.map((c) => (
            <option key={c.key} value={c.key}>
              {labelFor(c.labels, i18n.language, c.key)}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1">
        {t("products.fields.name")}
        <input
          value={draft.name}
          maxLength={200}
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          className={input}
        />
      </label>
      <label className="flex flex-col gap-1">
        {t("products.fields.description")}
        <textarea
          value={draft.description}
          maxLength={2000}
          onChange={(e) => setDraft({ ...draft, description: e.target.value })}
          className={input}
        />
      </label>
      <AttributeFields
        defs={defs}
        level="product"
        texts={draft.attributes}
        setTexts={(attributes) => setDraft({ ...draft, attributes })}
      />
      <label className="flex flex-col gap-1">
        {t("products.fields.status")}
        <select
          value={draft.status}
          onChange={(e) => setDraft({ ...draft, status: e.target.value as "draft" | "active" })}
          className={input}
        >
          <option value="active">{t("products.statuses.active")}</option>
          <option value="draft">{t("products.statuses.draft")}</option>
        </select>
      </label>
      {draft.status === "draft" && <p className="text-slate-600">{t("products.hints.draft")}</p>}
      {selected?.default_tracking === "serial" && (
        <p className="text-slate-600">{t("products.hints.serial")}</p>
      )}
      <h3 className="font-medium">{t("products.fields.variants")}</h3>
      {draft.variants.map((v, i) => (
        <div key={i} className="rounded border border-slate-200 p-3">
          <VariantFields
            defs={defs}
            units={units.data}
            draft={v}
            currency={shop.default_currency}
            setDraft={(nv) =>
              setDraft({ ...draft, variants: draft.variants.map((x, j) => (j === i ? nv : x)) })
            }
          />
        </div>
      ))}
      {draft.variants.length < 20 && (
        <button
          type="button"
          onClick={() =>
            setDraft({
              ...draft,
              variants: [...draft.variants, emptyVariantDraft(selected?.default_unit ?? "piece")],
            })
          }
          className={plainButton}
        >
          {t("products.actions.addVariant")}
        </button>
      )}
      {(problem || create.isError) && (
        <p role="alert" className="text-red-700">
          {problem ?? errorMessage(create.error)}
        </p>
      )}
      <div className="flex gap-2">
        <button type="button" disabled={create.isPending} onClick={submit} className={button}>
          {create.isPending ? t("products.creating") : t("products.create")}
        </button>
        <button type="button" onClick={onCancel} className={plainButton}>
          {t("products.cancel")}
        </button>
      </div>
    </section>
  );
}

function ProductDetail({
  shop,
  id,
  canWrite,
  onBack,
}: {
  shop: ShopMembership;
  id: string;
  canWrite: boolean;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const product = useProduct(shop.id, id);
  const update = useUpdateProduct(shop.id);
  const category = useCategory(product.data?.category_key ?? null);
  const units = useCatalogUnits();
  const [name, setName] = useState<string | null>(null);
  const [description, setDescription] = useState<string | null>(null);
  const [attrs, setAttrs] = useState<Record<string, string> | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  if (product.isPending || !units.data || (category.isPending && !category.data))
    return <p className="mt-6 text-sm">{t("products.loading")}</p>;
  if (product.isError) {
    return (
      <p role="alert" className="mt-6 text-sm text-red-700">
        {errorMessage(product.error)}
      </p>
    );
  }
  const p = product.data;
  const defs = category.data?.attributes ?? [];
  const attrTexts =
    attrs ?? Object.fromEntries(Object.entries(p.attributes).map(([k, v]) => [k, String(v)]));

  function saveDetails() {
    setProblem(null);
    setSaved(false);
    const body: {
      name?: string;
      description?: string | null;
      attributes?: Record<string, string | number | boolean>;
    } = {};
    if (name !== null && name.trim() !== p.name) body.name = name.trim();
    if (description !== null && description.trim() !== (p.description ?? ""))
      body.description = description.trim() === "" ? null : description.trim();
    if (attrs !== null) {
      const a = attributesFromTexts(defs, "product", attrs);
      if (!a.ok) return setProblem(t("products.fieldProblem", { field: a.field }));
      body.attributes = a.value;
    }
    if (Object.keys(body).length === 0) return;
    update.mutate(
      { productId: p.id, body },
      {
        onSuccess: () => {
          setSaved(true);
          setName(null);
          setDescription(null);
          setAttrs(null);
        },
      },
    );
  }

  const setStatus = (status: "draft" | "active" | "archived") => {
    setProblem(null);
    setSaved(false);
    update.mutate({ productId: p.id, body: { status } });
  };

  return (
    <section className="mt-6 flex flex-col gap-3 text-sm">
      <button type="button" onClick={onBack} className={plainButton}>
        {t("products.back")}
      </button>
      <h2 className="text-lg font-semibold">{p.name}</h2>
      <p className="text-slate-600">
        {t(`products.statuses.${p.status}`)} · {p.category_key}
      </p>
      {canWrite && (
        <>
          <label className="flex flex-col gap-1">
            {t("products.fields.name")}
            <input
              value={name ?? p.name}
              maxLength={200}
              onChange={(e) => setName(e.target.value)}
              className={input}
            />
          </label>
          <label className="flex flex-col gap-1">
            {t("products.fields.description")}
            <textarea
              value={description ?? p.description ?? ""}
              maxLength={2000}
              onChange={(e) => setDescription(e.target.value)}
              className={input}
            />
          </label>
          <AttributeFields defs={defs} level="product" texts={attrTexts} setTexts={setAttrs} />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={update.isPending}
              onClick={saveDetails}
              className={button}
            >
              {update.isPending ? t("products.saving") : t("products.save")}
            </button>
            {p.status === "draft" && (
              <button
                type="button"
                disabled={update.isPending}
                onClick={() => setStatus("active")}
                className={plainButton}
              >
                {t("products.actions.makeActive")}
              </button>
            )}
            {p.status === "active" && (
              <button
                type="button"
                disabled={update.isPending}
                onClick={() => setStatus("archived")}
                className={plainButton}
              >
                {t("products.actions.archive")}
              </button>
            )}
            {p.status === "archived" && (
              <button
                type="button"
                disabled={update.isPending}
                onClick={() => setStatus("active")}
                className={plainButton}
              >
                {t("products.actions.restore")}
              </button>
            )}
          </div>
        </>
      )}
      {(problem || update.isError) && (
        <p role="alert" className="text-red-700">
          {problem ?? errorMessage(update.error)}
        </p>
      )}
      {saved && <p className="text-green-700">{t("products.saved")}</p>}

      <h3 className="font-medium">{t("products.fields.variants")}</h3>
      {p.variants.length === 0 && <p className="text-slate-600">{t("products.noActiveVariant")}</p>}
      {p.variants.map((v) => (
        <VariantRow
          key={v.id}
          shop={shop}
          product={p}
          variant={v}
          defs={defs}
          units={units.data}
          canWrite={canWrite && p.status !== "archived"}
        />
      ))}
      {canWrite && p.status !== "archived" && (
        <AddVariant
          shop={shop}
          product={p}
          defs={defs}
          units={units.data}
          defaultUnit={category.data?.default_unit ?? "piece"}
        />
      )}
    </section>
  );
}

function VariantRow({
  shop,
  product,
  variant,
  defs,
  units,
  canWrite,
}: {
  shop: ShopMembership;
  product: Product;
  variant: Variant;
  defs: AttributeDef[];
  units: CatalogUnit[];
  canWrite: boolean;
}) {
  const { t, i18n } = useTranslation();
  const errorMessage = useErrorMessage();
  const update = useUpdateVariant(shop.id);
  const [draft, setDraft] = useState<VariantDraft | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const unit = units.find((u) => u.code === variant.unit_code);

  function save() {
    if (!draft) return;
    const r = variantDraftToPatch(draft, variant, defs, variant.currency);
    if (!r.ok) return setProblem(t("products.fieldProblem", { field: r.field }));
    setProblem(null);
    if (r.value === null) return setDraft(null);
    update.mutate(
      { productId: product.id, variantId: variant.id, body: r.value },
      { onSuccess: () => setDraft(null) },
    );
  }

  return (
    <div className="flex flex-col gap-2 rounded border border-slate-200 p-3">
      <p className="font-medium">
        {variant.name} ·{" "}
        {formatMoney(
          { amount_minor: variant.price_minor, currency: variant.currency },
          i18n.language,
        )}{" "}
        / {unit?.name ?? variant.unit_code}
      </p>
      <p className="text-slate-600">
        {variant.sku ?? "-"} ·{" "}
        {t(`products.statuses.${variant.status === "archived" ? "variantArchived" : "active"}`)}
      </p>
      {canWrite && draft === null && (
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setDraft(variantToDraft(variant))}
            className={plainButton}
          >
            {t("products.save")}…
          </button>
          <button
            type="button"
            disabled={update.isPending}
            onClick={() =>
              update.mutate({
                productId: product.id,
                variantId: variant.id,
                body: { status: variant.status === "active" ? "archived" : "active" },
              })
            }
            className={plainButton}
          >
            {variant.status === "active"
              ? t("products.actions.archiveVariant")
              : t("products.actions.restoreVariant")}
          </button>
        </div>
      )}
      {draft !== null && (
        <>
          <VariantFields
            defs={defs}
            units={units}
            draft={draft}
            setDraft={setDraft}
            currency={variant.currency}
          />
          <div className="flex gap-2">
            <button type="button" disabled={update.isPending} onClick={save} className={button}>
              {update.isPending ? t("products.saving") : t("products.save")}
            </button>
            <button type="button" onClick={() => setDraft(null)} className={plainButton}>
              {t("products.cancel")}
            </button>
          </div>
        </>
      )}
      {(problem || update.isError) && (
        <p role="alert" className="text-red-700">
          {problem ?? errorMessage(update.error)}
        </p>
      )}
    </div>
  );
}

function AddVariant({
  shop,
  product,
  defs,
  units,
  defaultUnit,
}: {
  shop: ShopMembership;
  product: Product;
  defs: AttributeDef[];
  units: CatalogUnit[];
  defaultUnit: string;
}) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const add = useAddVariant(shop.id);
  const [draft, setDraft] = useState<VariantDraft | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  if (draft === null) {
    return (
      <button
        type="button"
        onClick={() => setDraft(emptyVariantDraft(defaultUnit))}
        className={plainButton}
      >
        {t("products.actions.addVariant")}
      </button>
    );
  }
  function submit() {
    if (!draft) return;
    const r = variantDraftToInput(draft, defs, shop.default_currency);
    if (!r.ok) return setProblem(t("products.fieldProblem", { field: r.field }));
    setProblem(null);
    add.mutate({ productId: product.id, body: r.value }, { onSuccess: () => setDraft(null) });
  }
  return (
    <div className="flex flex-col gap-2 rounded border border-slate-200 p-3">
      <VariantFields
        defs={defs}
        units={units}
        draft={draft}
        setDraft={setDraft}
        currency={shop.default_currency}
      />
      {(problem || add.isError) && (
        <p role="alert" className="text-red-700">
          {problem ?? errorMessage(add.error)}
        </p>
      )}
      <div className="flex gap-2">
        <button type="button" disabled={add.isPending} onClick={submit} className={button}>
          {add.isPending ? t("products.saving") : t("products.save")}
        </button>
        <button type="button" onClick={() => setDraft(null)} className={plainButton}>
          {t("products.cancel")}
        </button>
      </div>
    </div>
  );
}
