"use client";

import {
  emptyStockDraft,
  newIdempotencyKey,
  reasonForMode,
  stockDraftToRequest,
  stockNumberText,
} from "@chatdukan/shared";
import type { InventoryItem, ShopMembership, StockDraft, StockMode } from "@chatdukan/shared";
import { useActiveShop, useAdjustStock, useInventory, useMovements } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";

const input = "rounded border border-slate-300 px-2 py-1";
const button = "self-start rounded bg-slate-900 px-3 py-1 text-white disabled:opacity-50";
const plainButton = "self-start rounded border border-slate-300 px-3 py-1 disabled:opacity-50";
const PAGE = 50;

/** Stock per variant for people with inventory.read. Changing needs inventory.adjust (the server decides; hiding is a convenience). */
export function InventoryPanel() {
  const { activeShop } = useActiveShop();
  if (
    !activeShop ||
    activeShop.status === "onboarding" ||
    !activeShop.permissions.includes("inventory.read")
  )
    return null;
  return (
    <Inventory shop={activeShop} canAdjust={activeShop.permissions.includes("inventory.adjust")} />
  );
}

function Inventory({ shop, canAdjust }: { shop: ShopMembership; canAdjust: boolean }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [offset, setOffset] = useState(0);
  const [search, setSearch] = useState("");
  const [outOnly, setOutOnly] = useState(false);
  const { t, i18n } = useTranslation();
  const errorMessage = useErrorMessage();
  const list = useInventory(shop.id, {
    limit: PAGE,
    offset,
    ...(search.trim() ? { q: search.trim() } : {}),
    ...(outOnly ? { out_of_stock: true } : {}),
  });

  // The open item is read from the list, so the numbers stay current after every save (the list reloads).
  const open = openId ? (list.data?.items.find((i) => i.variant_id === openId) ?? null) : null;
  if (open)
    return (
      <StockDetail shop={shop} item={open} canAdjust={canAdjust} onBack={() => setOpenId(null)} />
    );

  return (
    <section className="mt-6 flex flex-col gap-3 text-sm">
      <h2 className="text-lg font-semibold">{t("inventory.title")}</h2>
      <div className="flex flex-wrap items-center gap-3">
        <input
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setOffset(0);
          }}
          placeholder={t("inventory.search")}
          aria-label={t("inventory.search")}
          className={`${input} min-w-0 flex-1`}
        />
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={outOnly}
            onChange={(e) => {
              setOutOnly(e.target.checked);
              setOffset(0);
            }}
          />
          {t("inventory.outOfStockOnly")}
        </label>
      </div>
      {list.isPending && <p>{t("inventory.loading")}</p>}
      {list.isError && (
        <p role="alert" className="text-red-700">
          {errorMessage(list.error)}
        </p>
      )}
      {list.data && list.data.items.length === 0 && (
        <p className="text-slate-600">{t("inventory.empty")}</p>
      )}
      <ul className="flex flex-col divide-y divide-slate-200 rounded border border-slate-200">
        {list.data?.items.map((i) => (
          <li key={i.variant_id}>
            <button
              type="button"
              onClick={() => setOpenId(i.variant_id)}
              className="flex w-full flex-col gap-1 p-3 text-start"
            >
              <span className="font-medium">
                {i.product_name} · {i.variant_name}
                {i.sku ? <span className="text-slate-500"> ({i.sku})</span> : null}
              </span>
              <span className="text-slate-600">
                {i.counted
                  ? `${t("inventory.available")}: ${stockNumberText(i.available, i18n.language)} ${i.unit_code}`
                  : t("inventory.notCounted")}
                {i.counted && i.reserved > 0
                  ? ` · ${t("inventory.reserved")}: ${stockNumberText(i.reserved, i18n.language)}`
                  : ""}
                {i.available <= 0 ? ` · ${t("inventory.outOfStock")}` : ""}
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
            onClick={() => setOffset(Math.max(0, offset - PAGE))}
            className={plainButton}
          >
            ‹
          </button>
          <button
            type="button"
            disabled={offset + PAGE >= list.data.total}
            onClick={() => setOffset(offset + PAGE)}
            className={plainButton}
          >
            ›
          </button>
        </div>
      )}
    </section>
  );
}

function StockDetail({
  shop,
  item,
  canAdjust,
  onBack,
}: {
  shop: ShopMembership;
  item: InventoryItem;
  canAdjust: boolean;
  onBack: () => void;
}) {
  const { t, i18n } = useTranslation();
  const errorMessage = useErrorMessage();
  const adjust = useAdjustStock(shop.id);
  const movements = useMovements(shop.id, item.variant_id, { limit: PAGE });
  const [draft, setDraft] = useState<StockDraft>(emptyStockDraft());
  // One key per button press: a double tap or a retry after a lost answer sends the SAME key and changes nothing twice.
  const [key, setKey] = useState<string>(() => newIdempotencyKey());
  const [fieldError, setFieldError] = useState(false);
  const [done, setDone] = useState<"saved" | "repeated" | null>(null);
  const n = (v: number) => stockNumberText(v, i18n.language);

  function save() {
    setDone(null);
    const r = stockDraftToRequest(item, draft, key);
    if (!r.ok) {
      setFieldError(true);
      return;
    }
    setFieldError(false);
    adjust.mutate(r.value, {
      onSuccess: (res) => {
        setDone(res.replayed ? "repeated" : "saved");
        setDraft(emptyStockDraft());
        setKey(newIdempotencyKey());
      },
    });
  }

  return (
    <section className="mt-6 flex max-w-xl flex-col gap-4 text-sm">
      <button type="button" onClick={onBack} className={plainButton}>
        {t("inventory.back")}
      </button>
      <h2 className="text-lg font-semibold">
        {item.product_name} · {item.variant_name}
      </h2>
      <dl className="grid grid-cols-3 gap-2 rounded border border-slate-200 p-3">
        <div>
          <dt className="text-slate-600">{t("inventory.onHand")}</dt>
          <dd className="text-base font-medium">
            {item.counted ? `${n(item.on_hand)} ${item.unit_code}` : "-"}
          </dd>
        </div>
        <div>
          <dt className="text-slate-600">{t("inventory.reserved")}</dt>
          <dd className="text-base font-medium">{n(item.reserved)}</dd>
        </div>
        <div>
          <dt className="text-slate-600">{t("inventory.available")}</dt>
          <dd className="text-base font-medium">{n(item.available)}</dd>
        </div>
      </dl>
      {!item.counted && <p className="text-slate-600">{t("inventory.notCounted")}</p>}

      {canAdjust && (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <h3 className="font-semibold">{t("inventory.change")}</h3>
          <div
            role="radiogroup"
            aria-label={t("inventory.change")}
            className="flex flex-wrap gap-2"
          >
            {(["add", "remove", "set"] as StockMode[]).map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={draft.mode === m}
                onClick={() => setDraft({ ...draft, mode: m, reason: reasonForMode(m) })}
                className={
                  draft.mode === m
                    ? "rounded bg-slate-900 px-3 py-1 text-white"
                    : "rounded border border-slate-300 px-3 py-1"
                }
              >
                {t(`inventory.modes.${m}`)}
              </button>
            ))}
          </div>
          <label className="flex flex-col gap-1">
            {t("inventory.quantity")} ({item.unit_code})
            <input
              value={draft.quantityText}
              inputMode="decimal"
              onChange={(e) => setDraft({ ...draft, quantityText: e.target.value })}
              aria-invalid={fieldError}
              className={input}
            />
          </label>
          <p className="text-slate-600">
            {t("inventory.reason")}: {t(`inventory.reasons.${draft.reason}`)}
          </p>
          <label className="flex flex-col gap-1">
            {t("inventory.note")}
            <input
              value={draft.note}
              maxLength={200}
              onChange={(e) => setDraft({ ...draft, note: e.target.value })}
              className={input}
            />
          </label>
          <p className="text-slate-600">{t("inventory.hint")}</p>
          {fieldError && (
            <p role="alert" className="text-red-700">
              {t("errors.validation_error")}
            </p>
          )}
          {adjust.isError && (
            <p role="alert" className="text-red-700">
              {errorMessage(adjust.error)}
            </p>
          )}
          {done && (
            <p role="status">{t(done === "saved" ? "inventory.saved" : "inventory.repeated")}</p>
          )}
          <button type="submit" disabled={adjust.isPending} className={button}>
            {adjust.isPending ? t("inventory.saving") : t("inventory.save")}
          </button>
        </form>
      )}

      <div className="flex flex-col gap-2">
        <h3 className="font-semibold">{t("inventory.history")}</h3>
        {movements.data && movements.data.movements.length === 0 && (
          <p className="text-slate-600">{t("inventory.noHistory")}</p>
        )}
        <ul className="flex flex-col divide-y divide-slate-200 rounded border border-slate-200">
          {movements.data?.movements.map((m) => {
            const change = m.delta_on_hand !== 0 ? m.delta_on_hand : m.delta_reserved;
            return (
              <li key={m.id} className="flex flex-col gap-1 p-3">
                <span className="font-medium">
                  {t(`inventory.movement.${m.reason}`)}: {change > 0 ? "+" : ""}
                  {n(change)}
                </span>
                <span className="text-slate-600">
                  {t("inventory.onHand")}: {n(m.on_hand_after)} · {t("inventory.reserved")}:{" "}
                  {n(m.reserved_after)} · {t(`inventory.sources.${m.source}`)} ·{" "}
                  {new Date(m.created_at).toLocaleString(i18n.language)}
                </span>
                {m.note && <span className="text-slate-600">{m.note}</span>}
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
