"use client";

import {
  addressDraftToRequest,
  customerDraftToCreate,
  customerDraftToUpdate,
  customerTitle,
  draftFromCustomer,
  emptyAddressDraft,
  emptyCustomerDraft,
} from "@chatdukan/shared";
import type {
  AddressDraft,
  CustomerAddress,
  CustomerDetail,
  CustomerDraft,
  ShopMembership,
} from "@chatdukan/shared";
import {
  useActiveShop,
  useAddAddress,
  useCountries,
  useCreateCustomer,
  useCustomer,
  useCustomers,
  useDeleteAddress,
  useUpdateAddress,
  useUpdateCustomer,
} from "@chatdukan/shared/hooks";
import { useErrorMessage, useLanguage, useTranslation } from "@chatdukan/shared/i18n";
import Link from "next/link";
import { useEffect, useState } from "react";

const input = "rounded border border-slate-300 px-2 py-1";
const button = "self-start rounded bg-slate-900 px-3 py-1 text-white disabled:opacity-50";
const plainButton = "self-start rounded border border-slate-300 px-3 py-1 disabled:opacity-50";
const PAGE = 50;

/**
 * Customers (phase 19B) for people with conversations.read. Adding or changing a customer or an address needs messages.send (the
 * server decides). There is no way to delete a customer here: an erasure request goes through the Privacy screen. Names and
 * profile names come from outside and are shown as plain text. A link from the inbox arrives as #<customer id>.
 */
export function CustomersPanel() {
  const { activeShop } = useActiveShop();
  if (
    !activeShop ||
    activeShop.status === "onboarding" ||
    !activeShop.permissions.includes("conversations.read")
  )
    return null;
  return (
    <Customers shop={activeShop} canWrite={activeShop.permissions.includes("messages.send")} />
  );
}

function Customers({ shop, canWrite }: { shop: ShopMembership; canWrite: boolean }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [offset, setOffset] = useState(0);
  const [search, setSearch] = useState("");
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();

  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (id) setOpenId(id);
  }, []);

  const list = useCustomers(shop.id, {
    limit: PAGE,
    offset,
    ...(search.trim() ? { q: search.trim() } : {}),
  });

  if (openId) {
    return (
      <CustomerDetailView
        shop={shop}
        customerId={openId}
        canWrite={canWrite}
        onBack={() => {
          window.history.replaceState(null, "", window.location.pathname);
          setOpenId(null);
        }}
      />
    );
  }
  if (adding)
    return (
      <AddCustomer
        shop={shop}
        onDone={(id) => {
          setAdding(false);
          setOpenId(id);
        }}
        onBack={() => setAdding(false)}
      />
    );

  return (
    <section className="mt-6 flex flex-col gap-3 text-sm">
      <h2 className="text-lg font-semibold">{t("customers.title")}</h2>
      <div className="flex flex-wrap items-center gap-3">
        <input
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setOffset(0);
          }}
          placeholder={t("customers.search")}
          aria-label={t("customers.search")}
          className={`${input} min-w-0 flex-1`}
        />
        {canWrite && (
          <button type="button" onClick={() => setAdding(true)} className={button}>
            {t("customers.add")}
          </button>
        )}
      </div>
      {list.isPending && <p>{t("customers.loading")}</p>}
      {list.isError && (
        <p role="alert" className="text-red-700">
          {errorMessage(list.error)}
        </p>
      )}
      {list.data && list.data.customers.length === 0 && (
        <p className="text-slate-600">{t("customers.empty")}</p>
      )}
      <ul className="flex flex-col divide-y divide-slate-200 rounded border border-slate-200">
        {list.data?.customers.map((c) => (
          <li key={c.id}>
            <button
              type="button"
              onClick={() => setOpenId(c.id)}
              className="flex w-full flex-col gap-1 p-3 text-start"
            >
              <span className="font-medium">
                {customerTitle(
                  { ...c },
                  t(c.anonymized ? "customers.erased" : "customers.unknown"),
                )}
              </span>
              <span className="text-slate-600">
                {[c.phone_e164, c.email].filter(Boolean).join(" · ")}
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

function FieldsForm({
  draft,
  setDraft,
  bad,
}: {
  draft: CustomerDraft;
  setDraft: (d: CustomerDraft) => void;
  bad: string | null;
}) {
  const { t } = useTranslation();
  return (
    <>
      <label className="flex flex-col gap-1">
        {t("customers.name")}
        <input
          value={draft.displayName}
          maxLength={120}
          onChange={(e) => setDraft({ ...draft, displayName: e.target.value })}
          aria-invalid={bad === "display_name"}
          className={input}
        />
      </label>
      <label className="flex flex-col gap-1">
        {t("customers.phone")}
        <input
          value={draft.phone}
          inputMode="tel"
          onChange={(e) => setDraft({ ...draft, phone: e.target.value })}
          aria-invalid={bad === "phone"}
          className={input}
        />
      </label>
      <p className="text-xs text-slate-500">{t("customers.phoneHint")}</p>
      <label className="flex flex-col gap-1">
        {t("customers.email")}
        <input
          value={draft.email}
          inputMode="email"
          onChange={(e) => setDraft({ ...draft, email: e.target.value })}
          aria-invalid={bad === "email"}
          className={input}
        />
      </label>
      {bad && (
        <p role="alert" className="text-red-700">
          {t(`customers.invalid.${bad}`)}
        </p>
      )}
    </>
  );
}

function AddCustomer({
  shop,
  onDone,
  onBack,
}: {
  shop: ShopMembership;
  onDone: (id: string) => void;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const create = useCreateCustomer(shop.id);
  const [draft, setDraft] = useState<CustomerDraft>(emptyCustomerDraft());
  const [bad, setBad] = useState<string | null>(null);

  return (
    <section className="mt-6 flex max-w-xl flex-col gap-3 text-sm">
      <button type="button" onClick={onBack} className={plainButton}>
        {t("customers.back")}
      </button>
      <h2 className="text-lg font-semibold">{t("customers.add")}</h2>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          const r = customerDraftToCreate(draft);
          if (!r.ok) {
            setBad(r.field);
            return;
          }
          setBad(null);
          create.mutate(r.value, { onSuccess: (c) => onDone(c.id) });
        }}
      >
        <FieldsForm draft={draft} setDraft={setDraft} bad={bad} />
        {create.isError && (
          <p role="alert" className="text-red-700">
            {errorMessage(create.error)}
          </p>
        )}
        <button type="submit" disabled={create.isPending} className={button}>
          {create.isPending ? t("customers.saving") : t("customers.save")}
        </button>
      </form>
    </section>
  );
}

function CustomerDetailView({
  shop,
  customerId,
  canWrite,
  onBack,
}: {
  shop: ShopMembership;
  customerId: string;
  canWrite: boolean;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const customer = useCustomer(shop.id, customerId);

  if (customer.isPending) return <p className="mt-6 text-sm">{t("customers.loading")}</p>;
  if (customer.isError) {
    return (
      <section className="mt-6 flex flex-col gap-3 text-sm">
        <button type="button" onClick={onBack} className={plainButton}>
          {t("customers.back")}
        </button>
        <p role="alert" className="text-red-700">
          {errorMessage(customer.error)}
        </p>
      </section>
    );
  }
  return <Detail shop={shop} customer={customer.data} canWrite={canWrite} onBack={onBack} />;
}

function Detail({
  shop,
  customer,
  canWrite,
  onBack,
}: {
  shop: ShopMembership;
  customer: CustomerDetail;
  canWrite: boolean;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const update = useUpdateCustomer(shop.id, customer.id);
  const [draft, setDraft] = useState<CustomerDraft>(() => draftFromCustomer(customer));
  const [bad, setBad] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const editable = canWrite && !customer.anonymized;

  return (
    <section className="mt-6 flex max-w-xl flex-col gap-4 text-sm">
      <button type="button" onClick={onBack} className={plainButton}>
        {t("customers.back")}
      </button>
      <h2 className="text-lg font-semibold">
        {customerTitle(customer, t(customer.anonymized ? "customers.erased" : "customers.unknown"))}
      </h2>
      <p className="text-slate-600">
        {t(`customers.source.${customer.source}`)} ·{" "}
        {t("customers.since", { date: new Date(customer.created_at).toLocaleDateString() })}
      </p>
      {customer.anonymized && (
        <p className="rounded border border-slate-200 p-3 text-slate-700">
          {t("customers.anonymized")}
        </p>
      )}

      {!customer.anonymized && (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            setSaved(false);
            const r = customerDraftToUpdate(customer, draft);
            if (!r.ok) {
              setBad(r.field);
              return;
            }
            setBad(null);
            update.mutate(r.value, {
              onSuccess: (c) => {
                setSaved(true);
                setDraft(draftFromCustomer(c));
              },
            });
          }}
        >
          {editable ? (
            <FieldsForm draft={draft} setDraft={setDraft} bad={bad} />
          ) : (
            <dl className="grid grid-cols-1 gap-1">
              <dt className="text-slate-600">{t("customers.phone")}</dt>
              <dd>{customer.phone_e164 ?? "-"}</dd>
              <dt className="text-slate-600">{t("customers.email")}</dt>
              <dd>{customer.email ?? "-"}</dd>
            </dl>
          )}
          {update.isError && (
            <p role="alert" className="text-red-700">
              {errorMessage(update.error)}
            </p>
          )}
          {saved && <p role="status">{t("customers.saved")}</p>}
          {editable && (
            <button type="submit" disabled={update.isPending} className={button}>
              {update.isPending ? t("customers.saving") : t("customers.save")}
            </button>
          )}
        </form>
      )}

      {customer.identities.length > 0 && (
        <div className="flex flex-col gap-1">
          <h3 className="font-semibold">{t("customers.channels")}</h3>
          <ul className="flex flex-col gap-1">
            {customer.identities.map((i) => (
              <li key={i.id} className="text-slate-700">
                {i.channel_key}
                {i.handle ? ` · ${i.handle}` : ""}
              </li>
            ))}
          </ul>
        </div>
      )}

      {customer.conversation_ids.length > 0 && (
        <div className="flex flex-col gap-1">
          <h3 className="font-semibold">{t("customers.conversations")}</h3>
          <ul className="flex flex-col gap-1">
            {customer.conversation_ids.map((id) => (
              <li key={id}>
                <Link href={`/dashboard/conversations#${id}`} className="underline">
                  {t("customers.openConversation")}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      {!customer.anonymized && <Addresses shop={shop} customer={customer} canWrite={canWrite} />}
    </section>
  );
}

function Addresses({
  shop,
  customer,
  canWrite,
}: {
  shop: ShopMembership;
  customer: CustomerDetail;
  canWrite: boolean;
}) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const { language } = useLanguage();
  const countries = useCountries();
  const add = useAddAddress(shop.id, customer.id);
  const change = useUpdateAddress(shop.id, customer.id);
  const remove = useDeleteAddress(shop.id, customer.id);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<AddressDraft>(() => emptyAddressDraft(shop.business_country));
  const [bad, setBad] = useState<string | null>(null);

  const row = (a: CustomerAddress) => (
    <li key={a.id} className="flex flex-col gap-1 p-3">
      <span className="font-medium">
        {a.label ? `${a.label} · ` : ""}
        {a.line1}
        {a.line2 ? `, ${a.line2}` : ""}
      </span>
      <span className="text-slate-600">
        {a.city}
        {a.postal_code ? ` ${a.postal_code}` : ""} · {a.country_code}
        {a.is_default ? ` · ${t("customers.addresses.default")}` : ""}
      </span>
      {canWrite && (
        <span className="flex gap-2">
          {!a.is_default && (
            <button
              type="button"
              disabled={change.isPending}
              onClick={() => change.mutate({ addressId: a.id, body: { is_default: true } })}
              className={plainButton}
            >
              {t("customers.addresses.makeDefault")}
            </button>
          )}
          <button
            type="button"
            disabled={remove.isPending}
            onClick={() => remove.mutate(a.id)}
            className={plainButton}
          >
            {t("customers.addresses.delete")}
          </button>
        </span>
      )}
    </li>
  );

  return (
    <div className="flex flex-col gap-2">
      <h3 className="font-semibold">{t("customers.addresses.title")}</h3>
      {customer.addresses.length === 0 && (
        <p className="text-slate-600">{t("customers.addresses.empty")}</p>
      )}
      <ul className="flex flex-col divide-y divide-slate-200 rounded border border-slate-200">
        {customer.addresses.map(row)}
      </ul>
      {(change.isError || remove.isError) && (
        <p role="alert" className="text-red-700">
          {errorMessage(change.error ?? remove.error)}
        </p>
      )}
      {canWrite && !open && (
        <button type="button" onClick={() => setOpen(true)} className={plainButton}>
          {t("customers.addresses.add")}
        </button>
      )}
      {canWrite && open && (
        <form
          className="flex flex-col gap-3 rounded border border-slate-200 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            const r = addressDraftToRequest(draft);
            if (!r.ok) {
              setBad(r.field);
              return;
            }
            setBad(null);
            add.mutate(r.value, {
              onSuccess: () => {
                setOpen(false);
                setDraft(emptyAddressDraft(shop.business_country));
              },
            });
          }}
        >
          <label className="flex flex-col gap-1">
            {t("customers.addresses.label")}
            <input
              value={draft.label}
              maxLength={40}
              onChange={(e) => setDraft({ ...draft, label: e.target.value })}
              className={input}
            />
          </label>
          <label className="flex flex-col gap-1">
            {t("customers.addresses.country")}
            <select
              value={draft.countryCode}
              onChange={(e) => setDraft({ ...draft, countryCode: e.target.value })}
              aria-invalid={bad === "country_code"}
              className={input}
            >
              {(
                countries.data?.countries ?? [
                  {
                    code: shop.business_country,
                    nameEn: shop.business_country,
                    nameNative: shop.business_country,
                  },
                ]
              ).map((c) => (
                <option key={c.code} value={c.code}>
                  {language === "ur" || c.nameNative === c.nameEn ? c.nameNative : c.nameEn}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            {t("customers.addresses.city")}
            <input
              value={draft.city}
              maxLength={100}
              onChange={(e) => setDraft({ ...draft, city: e.target.value })}
              aria-invalid={bad === "city"}
              className={input}
            />
          </label>
          <label className="flex flex-col gap-1">
            {t("customers.addresses.line1")}
            <input
              value={draft.line1}
              maxLength={200}
              onChange={(e) => setDraft({ ...draft, line1: e.target.value })}
              aria-invalid={bad === "line1"}
              className={input}
            />
          </label>
          <label className="flex flex-col gap-1">
            {t("customers.addresses.line2")}
            <input
              value={draft.line2}
              maxLength={200}
              onChange={(e) => setDraft({ ...draft, line2: e.target.value })}
              className={input}
            />
          </label>
          <label className="flex flex-col gap-1">
            {t("customers.addresses.postal")}
            <input
              value={draft.postalCode}
              maxLength={20}
              onChange={(e) => setDraft({ ...draft, postalCode: e.target.value })}
              className={input}
            />
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={draft.isDefault}
              onChange={(e) => setDraft({ ...draft, isDefault: e.target.checked })}
            />
            {t("customers.addresses.default")}
          </label>
          {bad && (
            <p role="alert" className="text-red-700">
              {t(`customers.addresses.invalid.${bad}`)}
            </p>
          )}
          {add.isError && (
            <p role="alert" className="text-red-700">
              {errorMessage(add.error)}
            </p>
          )}
          <div className="flex gap-2">
            <button type="submit" disabled={add.isPending} className={button}>
              {add.isPending ? t("customers.saving") : t("customers.save")}
            </button>
            <button type="button" onClick={() => setOpen(false)} className={plainButton}>
              {t("customers.back")}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
