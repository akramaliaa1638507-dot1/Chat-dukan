import { courierJobActions, formatMoney, isLiveCourierJob, parseCashText } from "@chatdukan/shared";
import type { CourierAction, CourierJob, CourierSettings, DeliveryResponse, ShopMembership } from "@chatdukan/shared";
import { useCourierCommand, useCourierJobs, useCourierPolicy, useCourierSettings, useDispatchCourier, useSaveBookingAttempts, useSaveCourierSettings } from "@chatdukan/shared/hooks";
import { useErrorMessage, useLanguage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import { Switch, Text, TextInput, View } from "react-native";
import { Btn, ErrorText, inputClass } from "./ui";

/** Courier bookings and settings on the phone (phase 175), inside the deliveries screen. Written, not run, not tried on a device. */
export function CourierPanel({ shop, onBack }: { shop: ShopMembership; onBack: () => void }) {
  const list = useCourierJobs(shop.id);
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  return (
    <View className="gap-3">
      <Btn label={t("deliveries.back")} onPress={onBack} />
      <Text className="text-lg font-semibold text-slate-900">{t("courier.title")}</Text>
      {list.isPending && <Text className="text-sm text-slate-700">{t("deliveries.loading")}</Text>}
      {list.isError && <ErrorText>{errorMessage(list.error)}</ErrorText>}
      {list.data && list.data.jobs.length === 0 && <Text className="text-sm text-slate-700">{t("courier.empty")}</Text>}
      {list.data?.jobs.map((j) => <JobCard key={j.id} shop={shop} job={j} />)}
      {shop.permissions.includes("integrations.manage") && <Settings shop={shop} />}
    </View>
  );
}

function JobCard({ shop, job }: { shop: ShopMembership; job: CourierJob }) {
  const [cashOpen, setCashOpen] = useState(false);
  const [text, setText] = useState("");
  const [bad, setBad] = useState(false);
  const command = useCourierCommand(shop.id);
  const { t } = useTranslation();
  const { language } = useLanguage();
  const errorMessage = useErrorMessage();
  const press = (a: CourierAction) => (a === "cash" ? setCashOpen(true) : command.mutate({ jobId: job.id, action: a }));
  const sendCash = () => {
    const minor = parseCashText(text, job.currency);
    setBad(minor === null);
    if (minor !== null) command.mutate({ jobId: job.id, action: "cash", collectedMinor: minor }, { onSuccess: () => setCashOpen(false) });
  };
  return (
    <View className="gap-2 rounded border border-slate-300 p-3">
      <View className="flex-row flex-wrap justify-between gap-2">
        <Text className="font-medium text-slate-900">{t("deliveries.order")} {job.order_id.slice(0, 8)}</Text>
        <Text className="text-slate-900">{t(`courier.status.${job.status}`)}</Text>
      </View>
      {job.cash_due && job.cod_amount_minor !== null && <Text className="text-sm text-slate-700">{t("deliveries.cashDue")}: {formatMoney({ amount_minor: job.cod_amount_minor, currency: job.currency }, language)}</Text>}
      {job.booking_ref && <Text className="text-sm text-slate-700">{t("courier.booked")}: {job.booking_ref}</Text>}
      {job.hold_reason && job.status === "held" && <Text className="text-sm text-slate-700">{job.hold_reason}</Text>}
      {job.booking_unknown && <Text className="text-sm text-slate-700">{t("courier.unknown")}</Text>}
      {job.courier_delivered && <Text className="text-sm text-slate-700">{t("courier.delivered")}</Text>}
      <View className="flex-row flex-wrap gap-2">
        {courierJobActions(job).map((a, i) => <Btn key={a} primary={i === 0} busy={command.isPending} label={t(`courier.action.${a}`)} onPress={() => press(a)} />)}
      </View>
      {cashOpen && (
        <View className="gap-2">
          <Text className="text-sm text-slate-700">{t("deliveries.cashAmount")} ({job.currency})</Text>
          <TextInput value={text} onChangeText={setText} keyboardType="decimal-pad" className={inputClass} accessibilityLabel={t("deliveries.cashAmount")} />
          <Btn primary busy={command.isPending} label={t("deliveries.confirm")} onPress={sendCash} />
        </View>
      )}
      {command.isSuccess && <Text className="text-sm text-slate-700">{t("courier.sent")}</Text>}
      {(bad || command.isError) && <ErrorText>{bad ? t("errors.bad_amount") : errorMessage(command.error)}</ErrorText>}
    </View>
  );
}

/** "Book courier" on one delivery. */
export function BookCourier({ shop, delivery }: { shop: ShopMembership; delivery: DeliveryResponse }) {
  const list = useCourierJobs(shop.id);
  const dispatch = useDispatchCourier(shop.id);
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  if (!list.data) return null;
  const job = list.data.jobs.find((j) => j.delivery_id === delivery.id && isLiveCourierJob(j.status));
  if (job) return <Text className="text-sm text-slate-700">{t("courier.title")}: {t(`courier.status.${job.status}`)}</Text>;
  return (
    <View className="gap-2">
      <Text className="text-sm text-slate-700">{t("courier.feeNote")}</Text>
      <Btn primary busy={dispatch.isPending || dispatch.isSuccess} label={t("courier.book")} onPress={() => dispatch.mutate(delivery.id)} />
      {dispatch.isSuccess && <Text className="text-sm text-slate-700">{t("courier.sent")}</Text>}
      {dispatch.isError && <ErrorText>{errorMessage(dispatch.error)}</ErrorText>}
    </View>
  );
}

function Settings({ shop }: { shop: ShopMembership }) {
  const settings = useCourierSettings(shop.id);
  const policy = useCourierPolicy(shop.id);
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const error = settings.error ?? policy.error;
  return (
    <View className="gap-3 border-t border-slate-200 pt-3">
      <Text className="text-lg font-semibold text-slate-900">{t("courier.settings")}</Text>
      {error && <ErrorText>{errorMessage(error)}</ErrorText>}
      {settings.data && !settings.data.couriers.some((c) => c.available) && <Text className="text-sm text-slate-700">{t("courier.noCourier")}</Text>}
      {settings.data?.couriers.filter((c) => c.available).map((c) => <CourierForm key={c.courier_key} shop={shop} courier={c} />)}
      {policy.data && <Attempts shop={shop} value={policy.data.max_booking_attempts} />}
    </View>
  );
}

const FIELDS = ["country", "city", "line", "contact_name", "contact_phone"] as const;
const LABELS = { country: "country", city: "city", line: "line", contact_name: "name", contact_phone: "phone" } as const;

function CourierForm({ shop, courier }: { shop: ShopMembership; courier: CourierSettings }) {
  const [enabled, setEnabled] = useState(courier.enabled);
  const [pickup, setPickup] = useState(() => Object.fromEntries(FIELDS.map((f) => [f, String(courier.pickup?.[f] ?? "")])) as Record<(typeof FIELDS)[number], string>);
  const save = useSaveCourierSettings(shop.id);
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const ready = FIELDS.every((f) => pickup[f].trim() !== "");
  const submit = () => save.mutate({ courierKey: courier.courier_key, body: { enabled, priority: courier.priority, pickup: { ...pickup, country: pickup.country.trim().toUpperCase() } } });
  return (
    <View className="gap-2 rounded border border-slate-300 p-3">
      <Text className="font-medium text-slate-900">{courier.name}</Text>
      <View className="flex-row items-center gap-2"><Switch value={enabled} onValueChange={setEnabled} accessibilityLabel={t("courier.enabled")} /><Text className="text-slate-900">{t("courier.enabled")}</Text></View>
      {FIELDS.map((f) => <View key={f} className="gap-1"><Text className="text-sm text-slate-700">{t(`courier.${LABELS[f]}`)}</Text><TextInput value={pickup[f]} onChangeText={(v) => setPickup({ ...pickup, [f]: v })} className={inputClass} accessibilityLabel={t(`courier.${LABELS[f]}`)} /></View>)}
      <Btn primary busy={!ready || save.isPending} label={t("courier.save")} onPress={submit} />
      {save.isSuccess && <Text className="text-sm text-slate-700">{t("courier.saved")}</Text>}
      {save.isError && <ErrorText>{errorMessage(save.error)}</ErrorText>}
    </View>
  );
}

function Attempts({ shop, value }: { shop: ShopMembership; value: number }) {
  const [text, setText] = useState(String(value));
  const save = useSaveBookingAttempts(shop.id);
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const n = Number(text);
  const invalid = !Number.isInteger(n) || n < 1 || n > 5;
  return (
    <View className="gap-2">
      <Text className="text-sm text-slate-700">{t("courier.attempts")}</Text>
      <TextInput value={text} onChangeText={setText} keyboardType="number-pad" className={inputClass} accessibilityLabel={t("courier.attempts")} />
      <Btn primary busy={invalid || save.isPending} label={t("courier.save")} onPress={() => save.mutate(n)} />
      {save.isSuccess && <Text className="text-sm text-slate-700">{t("courier.saved")}</Text>}
      {save.isError && <ErrorText>{errorMessage(save.error)}</ErrorText>}
    </View>
  );
}
