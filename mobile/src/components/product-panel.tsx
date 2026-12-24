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
import { Pressable, Text, TextInput, View } from "react-native";

/** Products and variants (phase 13), same rules and shared helpers as the web screen. Changing needs catalog.write. */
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

function Btn({
  label,
  onPress,
  busy,
  primary,
}: {
  label: string;
  onPress: () => void;
  busy?: boolean;
  primary?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={busy}
      onPress={onPress}
      className={`self-start rounded px-3 py-2 ${primary ? "bg-slate-900" : "border border-slate-300"}`}
      style={{ opacity: busy ? 0.5 : 1 }}
    >
      <Text className={`text-sm ${primary ? "text-white" : "text-slate-900"}`}>{label}</Text>
    </Pressable>
  );
}

function Field({
  label,
  value,
  onChange,
  numeric,
  multiline,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  numeric?: boolean;
  multiline?: boolean;
}) {
  return (
    <View className="gap-1">
      <Text className="text-sm text-slate-700">{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChange}
        multiline={multiline}
        keyboardType={numeric ? "decimal-pad" : "default"}
        className="rounded border border-slate-300 px-2 py-2 text-sm text-slate-900"
      />
    </View>
  );
}

/** A row of tappable options (a phone has no drop-down worth using). */
function Choice({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
}) {
  return (
    <View className="gap-1">
      <Text className="text-sm text-slate-700">{label}</Text>
      <View className="flex-row flex-wrap gap-2">
        {options.map((o) => (
          <Pressable
            key={o.value}
            accessibilityRole="button"
            accessibilityState={{ selected: o.value === value }}
            onPress={() => onChange(o.value)}
            className={`rounded border px-3 py-2 ${o.value === value ? "border-slate-900 bg-slate-900" : "border-slate-300"}`}
          >
            <Text className={`text-sm ${o.value === value ? "text-white" : "text-slate-900"}`}>
              {o.label}
            </Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

function Problem({ text }: { text: string | null }) {
  return text ? (
    <Text accessibilityRole="alert" className="text-sm text-red-700">
      {text}
    </Text>
  ) : null;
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
    <View className="mt-4 gap-3">
      <View className="flex-row items-center justify-between gap-2">
        <Text className="text-lg font-semibold text-slate-900">{t("products.title")}</Text>
        {canWrite && <Btn primary label={t("products.newProduct")} onPress={onNew} />}
      </View>
      {list.isPending && <Text className="text-sm text-slate-700">{t("products.loading")}</Text>}
      {list.isError && <Problem text={errorMessage(list.error)} />}
      {list.data && list.data.products.length === 0 && (
        <Text className="text-sm text-slate-600">{t("products.empty")}</Text>
      )}
      {list.data?.products.map((p) => (
        <Pressable
          key={p.id}
          accessibilityRole="button"
          onPress={() => onOpen(p.id)}
          className="gap-1 rounded border border-slate-200 p-3"
        >
          <Text className="text-sm font-medium text-slate-900">{p.name}</Text>
          <Text className="text-sm text-slate-600">
            {t(`products.statuses.${p.status}`)} ·{" "}
            {t("products.variantsCount", { count: p.active_variant_count })}
            {priceRangeText(p, i18n.language) ? ` · ${priceRangeText(p, i18n.language)}` : ""}
          </Text>
        </Pressable>
      ))}
      {list.data && list.data.total > list.data.limit && (
        <View className="flex-row gap-2">
          <Btn label="‹" busy={offset === 0} onPress={() => setOffset(Math.max(0, offset - 50))} />
          <Btn
            label="›"
            busy={offset + 50 >= list.data.total}
            onPress={() => setOffset(offset + 50)}
          />
        </View>
      )}
    </View>
  );
}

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
          if (d.value_type === "enum")
            return (
              <Choice
                key={d.key}
                label={label}
                value={value}
                options={(d.constraints.options ?? []).map((o) => ({ value: o, label: o }))}
                onChange={set}
              />
            );
          if (d.value_type === "boolean")
            return (
              <Choice
                key={d.key}
                label={label}
                value={value}
                options={[
                  { value: "true", label: t("products.fields.yes") },
                  { value: "false", label: t("products.fields.no") },
                ]}
                onChange={set}
              />
            );
          return (
            <Field
              key={d.key}
              label={label}
              value={value}
              onChange={set}
              numeric={d.value_type === "integer" || d.value_type === "decimal"}
            />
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
    <View className="gap-2">
      <Field
        label={t("products.fields.variantName")}
        value={draft.name}
        onChange={(v) => setDraft({ ...draft, name: v })}
      />
      <Choice
        label={t("products.fields.unit")}
        value={draft.unitCode}
        options={units.map((u) => ({ value: u.code, label: u.name }))}
        onChange={(code) =>
          setDraft({
            ...draft,
            unitCode: code,
            ...(units.find((u) => u.code === code)?.allows_fraction
              ? {}
              : { stepText: "1", minText: "1" }),
          })
        }
      />
      <Field
        label={t("products.fields.price", { unit: unit?.name ?? draft.unitCode, currency })}
        value={draft.priceText}
        numeric
        onChange={(v) => setDraft({ ...draft, priceText: v })}
      />
      {unit?.allows_fraction && (
        <>
          <Field
            label={t("products.fields.step")}
            value={draft.stepText}
            numeric
            onChange={(v) => setDraft({ ...draft, stepText: v })}
          />
          <Field
            label={t("products.fields.min")}
            value={draft.minText}
            numeric
            onChange={(v) => setDraft({ ...draft, minText: v })}
          />
        </>
      )}
      <Field
        label={t("products.fields.sku")}
        value={draft.sku}
        onChange={(v) => setDraft({ ...draft, sku: v })}
      />
      <AttributeFields
        defs={defs}
        level="variant"
        texts={draft.attributes}
        setTexts={(attributes) => setDraft({ ...draft, attributes })}
      />
    </View>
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
    if (!r.ok) return setProblem(t("products.fieldProblem", { field: r.field }));
    setProblem(null);
    create.mutate(r.value, { onSuccess: (p) => onDone((p as Product).id) });
  }

  if (!units.data || !categories.data || (category.isPending && !category.data))
    return <Text className="mt-4 text-sm text-slate-700">{t("products.loading")}</Text>;
  const selected = categories.data.categories.find((c) => c.key === draft.categoryKey);
  return (
    <View className="mt-4 gap-3">
      <Text className="text-lg font-semibold text-slate-900">{t("products.newProduct")}</Text>
      <Choice
        label={t("products.fields.category")}
        value={draft.categoryKey}
        options={categories.data.categories.map((c) => ({
          value: c.key,
          label: labelFor(c.labels, i18n.language, c.key),
        }))}
        onChange={chooseCategory}
      />
      <Field
        label={t("products.fields.name")}
        value={draft.name}
        onChange={(v) => setDraft({ ...draft, name: v })}
      />
      <Field
        label={t("products.fields.description")}
        value={draft.description}
        multiline
        onChange={(v) => setDraft({ ...draft, description: v })}
      />
      <AttributeFields
        defs={defs}
        level="product"
        texts={draft.attributes}
        setTexts={(attributes) => setDraft({ ...draft, attributes })}
      />
      <Choice
        label={t("products.fields.status")}
        value={draft.status}
        options={[
          { value: "active", label: t("products.statuses.active") },
          { value: "draft", label: t("products.statuses.draft") },
        ]}
        onChange={(v) => setDraft({ ...draft, status: v as "draft" | "active" })}
      />
      {draft.status === "draft" && (
        <Text className="text-sm text-slate-600">{t("products.hints.draft")}</Text>
      )}
      {selected?.default_tracking === "serial" && (
        <Text className="text-sm text-slate-600">{t("products.hints.serial")}</Text>
      )}
      <Text className="font-medium text-slate-900">{t("products.fields.variants")}</Text>
      {draft.variants.map((v, i) => (
        <View key={i} className="rounded border border-slate-200 p-3">
          <VariantFields
            defs={defs}
            units={units.data}
            draft={v}
            currency={shop.default_currency}
            setDraft={(nv) =>
              setDraft({ ...draft, variants: draft.variants.map((x, j) => (j === i ? nv : x)) })
            }
          />
        </View>
      ))}
      {draft.variants.length < 20 && (
        <Btn
          label={t("products.actions.addVariant")}
          onPress={() =>
            setDraft({
              ...draft,
              variants: [...draft.variants, emptyVariantDraft(selected?.default_unit ?? "piece")],
            })
          }
        />
      )}
      <Problem text={problem ?? (create.isError ? errorMessage(create.error) : null)} />
      <View className="flex-row gap-2">
        <Btn
          primary
          busy={create.isPending}
          label={create.isPending ? t("products.creating") : t("products.create")}
          onPress={submit}
        />
        <Btn label={t("products.cancel")} onPress={onCancel} />
      </View>
    </View>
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
    return <Text className="mt-4 text-sm text-slate-700">{t("products.loading")}</Text>;
  if (product.isError) return <Problem text={errorMessage(product.error)} />;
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
    <View className="mt-4 gap-3">
      <Btn label={t("products.back")} onPress={onBack} />
      <Text className="text-lg font-semibold text-slate-900">{p.name}</Text>
      <Text className="text-sm text-slate-600">
        {t(`products.statuses.${p.status}`)} · {p.category_key}
      </Text>
      {canWrite && (
        <>
          <Field label={t("products.fields.name")} value={name ?? p.name} onChange={setName} />
          <Field
            label={t("products.fields.description")}
            value={description ?? p.description ?? ""}
            multiline
            onChange={setDescription}
          />
          <AttributeFields defs={defs} level="product" texts={attrTexts} setTexts={setAttrs} />
          <View className="flex-row flex-wrap gap-2">
            <Btn
              primary
              busy={update.isPending}
              label={update.isPending ? t("products.saving") : t("products.save")}
              onPress={saveDetails}
            />
            {p.status === "draft" && (
              <Btn
                busy={update.isPending}
                label={t("products.actions.makeActive")}
                onPress={() => setStatus("active")}
              />
            )}
            {p.status === "active" && (
              <Btn
                busy={update.isPending}
                label={t("products.actions.archive")}
                onPress={() => setStatus("archived")}
              />
            )}
            {p.status === "archived" && (
              <Btn
                busy={update.isPending}
                label={t("products.actions.restore")}
                onPress={() => setStatus("active")}
              />
            )}
          </View>
        </>
      )}
      <Problem text={problem ?? (update.isError ? errorMessage(update.error) : null)} />
      {saved && <Text className="text-sm text-green-700">{t("products.saved")}</Text>}
      <Text className="font-medium text-slate-900">{t("products.fields.variants")}</Text>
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
    </View>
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
    <View className="gap-2 rounded border border-slate-200 p-3">
      <Text className="text-sm font-medium text-slate-900">
        {variant.name} ·{" "}
        {formatMoney(
          { amount_minor: variant.price_minor, currency: variant.currency },
          i18n.language,
        )}{" "}
        / {unit?.name ?? variant.unit_code}
      </Text>
      <Text className="text-sm text-slate-600">
        {variant.sku ?? "-"} ·{" "}
        {t(`products.statuses.${variant.status === "archived" ? "variantArchived" : "active"}`)}
      </Text>
      {canWrite && draft === null && (
        <View className="flex-row flex-wrap gap-2">
          <Btn label={`${t("products.save")}…`} onPress={() => setDraft(variantToDraft(variant))} />
          <Btn
            busy={update.isPending}
            label={
              variant.status === "active"
                ? t("products.actions.archiveVariant")
                : t("products.actions.restoreVariant")
            }
            onPress={() =>
              update.mutate({
                productId: product.id,
                variantId: variant.id,
                body: { status: variant.status === "active" ? "archived" : "active" },
              })
            }
          />
        </View>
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
          <View className="flex-row gap-2">
            <Btn
              primary
              busy={update.isPending}
              label={update.isPending ? t("products.saving") : t("products.save")}
              onPress={save}
            />
            <Btn label={t("products.cancel")} onPress={() => setDraft(null)} />
          </View>
        </>
      )}
      <Problem text={problem ?? (update.isError ? errorMessage(update.error) : null)} />
    </View>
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
  if (draft === null)
    return (
      <Btn
        label={t("products.actions.addVariant")}
        onPress={() => setDraft(emptyVariantDraft(defaultUnit))}
      />
    );
  function submit() {
    if (!draft) return;
    const r = variantDraftToInput(draft, defs, shop.default_currency);
    if (!r.ok) return setProblem(t("products.fieldProblem", { field: r.field }));
    setProblem(null);
    add.mutate({ productId: product.id, body: r.value }, { onSuccess: () => setDraft(null) });
  }
  return (
    <View className="gap-2 rounded border border-slate-200 p-3">
      <VariantFields
        defs={defs}
        units={units}
        draft={draft}
        setDraft={setDraft}
        currency={shop.default_currency}
      />
      <Problem text={problem ?? (add.isError ? errorMessage(add.error) : null)} />
      <View className="flex-row gap-2">
        <Btn
          primary
          busy={add.isPending}
          label={add.isPending ? t("products.saving") : t("products.save")}
          onPress={submit}
        />
        <Btn label={t("products.cancel")} onPress={() => setDraft(null)} />
      </View>
    </View>
  );
}
