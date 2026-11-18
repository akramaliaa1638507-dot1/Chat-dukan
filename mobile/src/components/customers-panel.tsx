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
import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { Btn, Check, Choice, ErrorText, inputClass } from "./ui";

const PAGE = 50;

/**
 * Customers on the phone (phase 19C), same rules and shared helpers as the web screen. Needs conversations.read; adding or changing a
 * customer or an address needs messages.send (the server decides). There is no way to delete a customer here: an erasure request goes
 * through the Privacy screen (web only for now). Names and profile names come from outside and are shown as plain Text.
 * The shell passes `initialId` when the inbox sent the person here, and `onOpenConversation` for the way back.
 */
export function CustomersPanel({
  initialId,
  onOpenConversation,
}: {
  initialId?: string | null;
  onOpenConversation?: (conversationId: string) => void;
}) {
  const { activeShop } = useActiveShop();
  if (
    !activeShop ||
    activeShop.status === "onboarding" ||
    !activeShop.permissions.includes("conversations.read")
  )
    return null;
  return (
    <Customers
      shop={activeShop}
      canWrite={activeShop.permissions.includes("messages.send")}
      initialId={initialId ?? null}
      onOpenConversation={onOpenConversation}
    />
  );
}

function Customers({
  shop,
  canWrite,
  initialId,
  onOpenConversation,
}: {
  shop: ShopMembership;
  canWrite: boolean;
  initialId: string | null;
  onOpenConversation: ((conversationId: string) => void) | undefined;
}) {
  const [openId, setOpenId] = useState<string | null>(initialId);
  const [adding, setAdding] = useState(false);
  const [offset, setOffset] = useState(0);
  const [search, setSearch] = useState("");
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();

  const list = useCustomers(shop.id, {
    limit: PAGE,
    offset,
    ...(search.trim() ? { q: search.trim() } : {}),
  });

  if (openId)
    return (
      <CustomerDetailView
        shop={shop}
        customerId={openId}
        canWrite={canWrite}
        onOpenConversation={onOpenConversation}
        onBack={() => setOpenId(null)}
      />
    );
  if (adding) {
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
  }

  return (
    <View className="gap-3">
      <Text className="text-lg font-semibold text-slate-900">{t("customers.title")}</Text>
      <TextInput
        value={search}
        onChangeText={(v) => {
          setSearch(v);
          setOffset(0);
        }}
        placeholder={t("customers.search")}
        accessibilityLabel={t("customers.search")}
        className={inputClass}
      />
      {canWrite && <Btn primary label={t("customers.add")} onPress={() => setAdding(true)} />}
      {list.isPending && <Text className="text-sm text-slate-700">{t("customers.loading")}</Text>}
      {list.isError && <ErrorText>{errorMessage(list.error)}</ErrorText>}
      {list.data && list.data.customers.length === 0 && (
        <Text className="text-sm text-slate-600">{t("customers.empty")}</Text>
      )}
      <View className="rounded border border-slate-200">
        {list.data?.customers.map((c) => (
          <Pressable
            key={c.id}
            accessibilityRole="button"
            onPress={() => setOpenId(c.id)}
            className="gap-1 border-b border-slate-200 p-3"
          >
            <Text className="text-sm font-medium text-slate-900">
              {customerTitle({ ...c }, t(c.anonymized ? "customers.erased" : "customers.unknown"))}
            </Text>
            <Text className="text-sm text-slate-600">
              {[c.phone_e164, c.email].filter(Boolean).join(" · ")}
            </Text>
          </Pressable>
        ))}
      </View>
      {list.data && list.data.total > list.data.limit && (
        <View className="flex-row gap-2">
          <Btn
            label="‹"
            onPress={() => setOffset(Math.max(0, offset - PAGE))}
            busy={offset === 0}
          />
          <Btn
            label="›"
            onPress={() => setOffset(offset + PAGE)}
            busy={offset + PAGE >= list.data.total}
          />
        </View>
      )}
    </View>
  );
}

function LabeledInput({
  label,
  value,
  onChange,
  invalid,
  maxLength,
  keyboardType,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  invalid?: boolean;
  maxLength?: number;
  keyboardType?: "default" | "phone-pad" | "email-address";
}) {
  return (
    <View className="gap-1">
      <Text className="text-sm text-slate-700">{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChange}
        accessibilityLabel={label}
        maxLength={maxLength}
        keyboardType={keyboardType ?? "default"}
        autoCapitalize="none"
        autoCorrect={false}
        className={
          invalid ? "rounded border border-red-700 px-2 py-2 text-sm text-slate-900" : inputClass
        }
      />
    </View>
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
      <LabeledInput
        label={t("customers.name")}
        value={draft.displayName}
        maxLength={120}
        invalid={bad === "display_name"}
        onChange={(v) => setDraft({ ...draft, displayName: v })}
      />
      <LabeledInput
        label={t("customers.phone")}
        value={draft.phone}
        keyboardType="phone-pad"
        invalid={bad === "phone"}
        onChange={(v) => setDraft({ ...draft, phone: v })}
      />
      <Text className="text-xs text-slate-500">{t("customers.phoneHint")}</Text>
      <LabeledInput
        label={t("customers.email")}
        value={draft.email}
        keyboardType="email-address"
        invalid={bad === "email"}
        onChange={(v) => setDraft({ ...draft, email: v })}
      />
      {bad && <ErrorText>{t(`customers.invalid.${bad}`)}</ErrorText>}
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

  function submit() {
    const r = customerDraftToCreate(draft);
    if (!r.ok) {
      setBad(r.field);
      return;
    }
    setBad(null);
    create.mutate(r.value, { onSuccess: (c) => onDone(c.id) });
  }

  return (
    <View className="gap-3">
      <Btn label={t("customers.back")} onPress={onBack} />
      <Text className="text-lg font-semibold text-slate-900">{t("customers.add")}</Text>
      <FieldsForm draft={draft} setDraft={setDraft} bad={bad} />
      {create.isError && <ErrorText>{errorMessage(create.error)}</ErrorText>}
      <Btn
        primary
        busy={create.isPending}
        label={create.isPending ? t("customers.saving") : t("customers.save")}
        onPress={submit}
      />
    </View>
  );
}

function CustomerDetailView({
  shop,
  customerId,
  canWrite,
  onOpenConversation,
  onBack,
}: {
  shop: ShopMembership;
  customerId: string;
  canWrite: boolean;
  onOpenConversation: ((conversationId: string) => void) | undefined;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const customer = useCustomer(shop.id, customerId);

  if (customer.isPending)
    return <Text className="text-sm text-slate-700">{t("customers.loading")}</Text>;
  if (customer.isError) {
    return (
      <View className="gap-3">
        <Btn label={t("customers.back")} onPress={onBack} />
        <ErrorText>{errorMessage(customer.error)}</ErrorText>
      </View>
    );
  }
  return (
    <Detail
      shop={shop}
      customer={customer.data}
      canWrite={canWrite}
      onOpenConversation={onOpenConversation}
      onBack={onBack}
    />
  );
}

function Detail({
  shop,
  customer,
  canWrite,
  onOpenConversation,
  onBack,
}: {
  shop: ShopMembership;
  customer: CustomerDetail;
  canWrite: boolean;
  onOpenConversation: ((conversationId: string) => void) | undefined;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const update = useUpdateCustomer(shop.id, customer.id);
  const [draft, setDraft] = useState<CustomerDraft>(() => draftFromCustomer(customer));
  const [bad, setBad] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const editable = canWrite && !customer.anonymized;

  function submit() {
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
  }

  return (
    <View className="gap-4">
      <Btn label={t("customers.back")} onPress={onBack} />
      <Text className="text-lg font-semibold text-slate-900">
        {customerTitle(customer, t(customer.anonymized ? "customers.erased" : "customers.unknown"))}
      </Text>
      <Text className="text-sm text-slate-600">
        {t(`customers.source.${customer.source}`)} ·{" "}
        {t("customers.since", { date: new Date(customer.created_at).toLocaleDateString() })}
      </Text>
      {customer.anonymized && (
        <Text className="rounded border border-slate-200 p-3 text-sm text-slate-700">
          {t("customers.anonymized")}
        </Text>
      )}

      {!customer.anonymized && (
        <View className="gap-3">
          {editable ? (
            <FieldsForm draft={draft} setDraft={setDraft} bad={bad} />
          ) : (
            <View className="gap-1">
              <Text className="text-sm text-slate-600">{t("customers.phone")}</Text>
              <Text className="text-sm text-slate-900">{customer.phone_e164 ?? "-"}</Text>
              <Text className="text-sm text-slate-600">{t("customers.email")}</Text>
              <Text className="text-sm text-slate-900">{customer.email ?? "-"}</Text>
            </View>
          )}
          {update.isError && <ErrorText>{errorMessage(update.error)}</ErrorText>}
          {saved && <Text className="text-sm text-slate-900">{t("customers.saved")}</Text>}
          {editable && (
            <Btn
              primary
              busy={update.isPending}
              label={update.isPending ? t("customers.saving") : t("customers.save")}
              onPress={submit}
            />
          )}
        </View>
      )}

      {customer.identities.length > 0 && (
        <View className="gap-1">
          <Text className="font-semibold text-slate-900">{t("customers.channels")}</Text>
          {customer.identities.map((i) => (
            <Text key={i.id} className="text-sm text-slate-700">
              {i.channel_key}
              {i.handle ? ` · ${i.handle}` : ""}
            </Text>
          ))}
        </View>
      )}

      {onOpenConversation && customer.conversation_ids.length > 0 && (
        <View className="gap-1">
          <Text className="font-semibold text-slate-900">{t("customers.conversations")}</Text>
          {customer.conversation_ids.map((id) => (
            <Pressable
              key={id}
              accessibilityRole="link"
              onPress={() => onOpenConversation(id)}
              className="self-start py-1"
            >
              <Text className="text-sm text-slate-900 underline">
                {t("customers.openConversation")}
              </Text>
            </Pressable>
          ))}
        </View>
      )}

      {!customer.anonymized && <Addresses shop={shop} customer={customer} canWrite={canWrite} />}
    </View>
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

  function submit() {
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
  }

  const row = (a: CustomerAddress) => (
    <View key={a.id} className="gap-1 border-b border-slate-200 p-3">
      <Text className="text-sm font-medium text-slate-900">
        {a.label ? `${a.label} · ` : ""}
        {a.line1}
        {a.line2 ? `, ${a.line2}` : ""}
      </Text>
      <Text className="text-sm text-slate-600">
        {a.city}
        {a.postal_code ? ` ${a.postal_code}` : ""} · {a.country_code}
        {a.is_default ? ` · ${t("customers.addresses.default")}` : ""}
      </Text>
      {canWrite && (
        <View className="flex-row flex-wrap gap-2">
          {!a.is_default && (
            <Btn
              busy={change.isPending}
              label={t("customers.addresses.makeDefault")}
              onPress={() => change.mutate({ addressId: a.id, body: { is_default: true } })}
            />
          )}
          <Btn
            busy={remove.isPending}
            label={t("customers.addresses.delete")}
            onPress={() => remove.mutate(a.id)}
          />
        </View>
      )}
    </View>
  );

  const countryOptions = (
    countries.data?.countries ?? [
      {
        code: shop.business_country,
        nameEn: shop.business_country,
        nameNative: shop.business_country,
      },
    ]
  ).map((c) => ({
    value: c.code,
    label: language === "ur" || c.nameNative === c.nameEn ? c.nameNative : c.nameEn,
  }));

  return (
    <View className="gap-2">
      <Text className="font-semibold text-slate-900">{t("customers.addresses.title")}</Text>
      {customer.addresses.length === 0 && (
        <Text className="text-sm text-slate-600">{t("customers.addresses.empty")}</Text>
      )}
      <View className="rounded border border-slate-200">{customer.addresses.map(row)}</View>
      {(change.isError || remove.isError) && (
        <ErrorText>{errorMessage(change.error ?? remove.error)}</ErrorText>
      )}
      {canWrite && !open && (
        <Btn label={t("customers.addresses.add")} onPress={() => setOpen(true)} />
      )}
      {canWrite && open && (
        <View className="gap-3 rounded border border-slate-200 p-3">
          <LabeledInput
            label={t("customers.addresses.label")}
            value={draft.label}
            maxLength={40}
            onChange={(v) => setDraft({ ...draft, label: v })}
          />
          <Choice
            label={t("customers.addresses.country")}
            value={draft.countryCode}
            options={countryOptions}
            onChange={(v) => setDraft({ ...draft, countryCode: v })}
          />
          <LabeledInput
            label={t("customers.addresses.city")}
            value={draft.city}
            maxLength={100}
            invalid={bad === "city"}
            onChange={(v) => setDraft({ ...draft, city: v })}
          />
          <LabeledInput
            label={t("customers.addresses.line1")}
            value={draft.line1}
            maxLength={200}
            invalid={bad === "line1"}
            onChange={(v) => setDraft({ ...draft, line1: v })}
          />
          <LabeledInput
            label={t("customers.addresses.line2")}
            value={draft.line2}
            maxLength={200}
            onChange={(v) => setDraft({ ...draft, line2: v })}
          />
          <LabeledInput
            label={t("customers.addresses.postal")}
            value={draft.postalCode}
            maxLength={20}
            onChange={(v) => setDraft({ ...draft, postalCode: v })}
          />
          <Check
            label={t("customers.addresses.default")}
            checked={draft.isDefault}
            onChange={(v) => setDraft({ ...draft, isDefault: v })}
          />
          {bad && <ErrorText>{t(`customers.addresses.invalid.${bad}`)}</ErrorText>}
          {add.isError && <ErrorText>{errorMessage(add.error)}</ErrorText>}
          <View className="flex-row gap-2">
            <Btn
              primary
              busy={add.isPending}
              label={add.isPending ? t("customers.saving") : t("customers.save")}
              onPress={submit}
            />
            <Btn label={t("customers.back")} onPress={() => setOpen(false)} />
          </View>
        </View>
      )}
    </View>
  );
}
