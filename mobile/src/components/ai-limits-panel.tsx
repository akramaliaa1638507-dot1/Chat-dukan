import type {
  Budget,
  BudgetForm,
  BudgetFormError,
  ShopMembership,
  SwitchTarget,
} from "@chatdukan/shared";
import {
  LIMIT_AGENT_KINDS,
  LIMIT_PERIODS,
  buildBudgetRequest,
  formatMicro,
  microToInput,
  switchViews,
} from "@chatdukan/shared";
import {
  useActiveShop,
  useAiBudgets,
  useAiSwitches,
  useAiUsage,
  useSetAiBudget,
  useSetAiSwitch,
} from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import { Text, TextInput, View } from "react-native";
import { Btn, Choice, ErrorText, inputClass } from "./ui";

const DAY_CHOICES = [7, 30, 90] as const;
const EMPTY_FORM: BudgetForm = {
  agent_kind: "customer_chat",
  period: "day",
  limit: "",
  perCall: "",
  steps: "5",
};
const STATUS_KEYS = {
  ok: 1,
  blocked: 1,
  over_budget: 1,
  scope_denied: 1,
  no_route: 1,
  no_prompt: 1,
  provider_failed: 1,
  bad_output: 1,
} as const;
const KIND_KEYS = { all: 1, customer_chat: 1, merchant_assistant: 1 } as const;

/** AI cost, pause switches and spending limits (phase 33-3B), same moves as the web page. Needs ai.manage; the server decides again on every call. */
export function AiLimitsPanel() {
  const { activeShop } = useActiveShop();
  if (!activeShop || !activeShop.permissions.includes("ai.manage")) return null;
  return <AiLimits shop={activeShop} />;
}

function AiLimits({ shop }: { shop: ShopMembership }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const [days, setDays] = useState<number>(30);
  const usage = useAiUsage(shop.id, days);
  const budgets = useAiBudgets(shop.id);
  const switches = useAiSwitches(shop.id);
  const setSwitch = useSetAiSwitch(shop.id);
  const setBudget = useSetAiBudget(shop.id);

  const [asking, setAsking] = useState<SwitchTarget | null>(null);
  const [reason, setReason] = useState("");
  const [form, setForm] = useState<BudgetForm>(EMPTY_FORM);
  const [formError, setFormError] = useState<BudgetFormError | null>(null);
  const [saved, setSaved] = useState(false);

  if (usage.isPending || budgets.isPending || switches.isPending)
    return <Text className="mt-2 text-sm text-slate-700">{t("aiLimits.loading")}</Text>;
  const failed = usage.error ?? budgets.error ?? switches.error;
  if (failed) return <ErrorText>{errorMessage(failed)}</ErrorText>;
  if (!usage.data || !budgets.data || !switches.data) return null;

  const currency = budgets.data.currency ?? usage.data.currency;
  const money = (micro: number) => formatMicro(micro, currency);
  const views = switchViews(switches.data.switches);
  const wholePaused = views.find((v) => v.target === "all")?.paused === true;
  const statusName = (s: string): string =>
    s in STATUS_KEYS ? t(`aiLimits.status.${s as keyof typeof STATUS_KEYS}`) : s;
  const kindName = (k: string): string =>
    k in KIND_KEYS ? t(`aiLimits.kind.${k as keyof typeof KIND_KEYS}`) : k;

  const toggle = (target: SwitchTarget, pause: boolean) => {
    const agent_kind = target === "all" ? null : target;
    if (pause) {
      if (asking !== target) return setAsking(target);
      if (reason.trim().length === 0) return;
      return setSwitch.mutate(
        { agent_kind, state: "blocked", reason: reason.trim() },
        {
          onSuccess: () => {
            setAsking(null);
            setReason("");
          },
        },
      );
    }
    setSwitch.mutate({ agent_kind, state: "released", reason: t("aiLimits.resumeReason") });
  };

  const edit = (b: Budget) => {
    setSaved(false);
    setFormError(null);
    setForm({
      agent_kind: b.agent_kind,
      period: b.period,
      limit: microToInput(b.limit_micros),
      perCall: microToInput(b.max_run_micros),
      steps: String(b.max_steps),
    });
  };
  const save = () => {
    setSaved(false);
    const built = buildBudgetRequest(form);
    if (!built.ok) return setFormError(built.error);
    setFormError(null);
    setBudget.mutate(built.value, { onSuccess: () => setSaved(true) });
  };

  return (
    <View className="mt-2 gap-6">
      <Text className="text-sm text-slate-600">
        {currency ? t("aiLimits.currencyNote", { currency }) : t("aiLimits.noCurrency")}
      </Text>

      <View className="gap-2">
        <Text className="text-lg font-semibold text-slate-900">{t("aiLimits.usageTitle")}</Text>
        <Choice
          label={t("aiLimits.daysLabel")}
          value={String(days)}
          options={DAY_CHOICES.map((d) => ({
            value: String(d),
            label: t("aiLimits.days", { days: d }),
          }))}
          onChange={(v) => setDays(Number(v))}
        />
        {usage.data.total_runs === 0 ? (
          <Text className="text-sm text-slate-900">{t("aiLimits.noUsage")}</Text>
        ) : (
          <>
            <Text className="text-sm text-slate-900">
              {t("aiLimits.total")}: {money(usage.data.total_cost_micro)} (
              {t("aiLimits.runsCount", { count: usage.data.total_runs })})
            </Text>
            <Text className="text-sm font-medium text-slate-900">{t("aiLimits.byKind")}</Text>
            {usage.data.by_kind.map((k) => (
              <Text key={k.agent_kind} className="text-sm text-slate-900">
                {kindName(k.agent_kind)}: {money(k.cost_micro)} (
                {t("aiLimits.runsCount", { count: k.runs })})
              </Text>
            ))}
            <Text className="text-sm font-medium text-slate-900">{t("aiLimits.byStatus")}</Text>
            {usage.data.by_status.map((s) => (
              <Text key={s.status} className="text-sm text-slate-900">
                {statusName(s.status)}: {s.runs}
              </Text>
            ))}
            <Text className="text-sm font-medium text-slate-900">{t("aiLimits.byDay")}</Text>
            {usage.data.by_day.map((d) => (
              <Text key={d.day} className="text-sm text-slate-900">
                {d.day}: {money(d.cost_micro)} ({d.runs})
              </Text>
            ))}
          </>
        )}
      </View>

      <View className="gap-3">
        <Text className="text-lg font-semibold text-slate-900">{t("aiLimits.switchesTitle")}</Text>
        {wholePaused ? (
          <Text className="text-sm text-slate-900">{t("aiLimits.pausedWhole")}</Text>
        ) : null}
        {views.map((v) => (
          <View key={v.target} className="gap-1 rounded border border-slate-200 p-3">
            <Text className="text-sm font-medium text-slate-900">
              {kindName(v.target)}: {v.paused ? t("aiLimits.paused") : t("aiLimits.running")}
            </Text>
            {v.paused && v.byItself ? (
              <Text className="text-sm text-amber-800">{t("aiLimits.pausedByItself")}</Text>
            ) : null}
            {v.paused && v.reason !== "" ? (
              <Text className="text-sm text-slate-600">{v.reason}</Text>
            ) : null}
            {asking === v.target && !v.paused ? (
              <View className="gap-1">
                <Text className="text-sm text-slate-700">{t("aiLimits.pauseReason")}</Text>
                <TextInput
                  value={reason}
                  onChangeText={setReason}
                  maxLength={300}
                  className={inputClass}
                />
              </View>
            ) : null}
            <View className="flex-row gap-2">
              <Btn
                primary={v.paused}
                busy={
                  setSwitch.isPending ||
                  (asking === v.target && !v.paused && reason.trim().length === 0)
                }
                label={
                  v.paused
                    ? t("aiLimits.resume")
                    : asking === v.target
                      ? t("aiLimits.confirmPause")
                      : t("aiLimits.pause")
                }
                onPress={() => toggle(v.target, !v.paused)}
              />
              {asking === v.target && !v.paused ? (
                <Btn
                  label={t("aiLimits.cancel")}
                  onPress={() => {
                    setAsking(null);
                    setReason("");
                  }}
                />
              ) : null}
            </View>
          </View>
        ))}
        {setSwitch.isError ? <ErrorText>{errorMessage(setSwitch.error)}</ErrorText> : null}
      </View>

      <View className="gap-3">
        <Text className="text-lg font-semibold text-slate-900">{t("aiLimits.budgetsTitle")}</Text>
        {budgets.data.budgets.length === 0 ? (
          <Text className="text-sm text-slate-900">{t("aiLimits.noBudgets")}</Text>
        ) : null}
        {budgets.data.budgets.map((b) => (
          <View key={b.id} className="gap-1 rounded border border-slate-200 p-3">
            <Text className="text-sm font-medium text-slate-900">
              {kindName(b.agent_kind)}, {t(`aiLimits.period.${b.period}`)}
            </Text>
            <Text className="text-sm text-slate-900">
              {t("aiLimits.spent")}: {money(b.spent_micros)} / {t("aiLimits.limit")}:{" "}
              {money(b.limit_micros)}
            </Text>
            <Text className="text-sm text-slate-900">
              {t("aiLimits.perCall")}: {money(b.max_run_micros)}. {t("aiLimits.steps")}:{" "}
              {b.max_steps}
            </Text>
            <Btn label={t("aiLimits.edit")} onPress={() => edit(b)} />
          </View>
        ))}

        <Text className="text-sm font-medium text-slate-900">{t("aiLimits.formTitle")}</Text>
        <Choice
          label={t("aiLimits.assistant")}
          value={form.agent_kind}
          options={LIMIT_AGENT_KINDS.map((k) => ({ value: k, label: kindName(k) }))}
          onChange={(v) => setForm({ ...form, agent_kind: v as BudgetForm["agent_kind"] })}
        />
        <Choice
          label={t("aiLimits.periodLabel")}
          value={form.period}
          options={LIMIT_PERIODS.map((p) => ({ value: p, label: t(`aiLimits.period.${p}`) }))}
          onChange={(v) => setForm({ ...form, period: v as BudgetForm["period"] })}
        />
        <View className="gap-1">
          <Text className="text-sm text-slate-700">{t("aiLimits.limit")}</Text>
          <TextInput
            value={form.limit}
            onChangeText={(v) => setForm({ ...form, limit: v })}
            keyboardType="decimal-pad"
            className={inputClass}
          />
        </View>
        <View className="gap-1">
          <Text className="text-sm text-slate-700">{t("aiLimits.perCall")}</Text>
          <TextInput
            value={form.perCall}
            onChangeText={(v) => setForm({ ...form, perCall: v })}
            keyboardType="decimal-pad"
            className={inputClass}
          />
        </View>
        <View className="gap-1">
          <Text className="text-sm text-slate-700">{t("aiLimits.steps")}</Text>
          <TextInput
            value={form.steps}
            onChangeText={(v) => setForm({ ...form, steps: v })}
            keyboardType="number-pad"
            className={inputClass}
          />
        </View>
        <Text className="text-sm text-slate-600">{t("aiLimits.moneyHelp")}</Text>
        {formError ? <ErrorText>{t(`aiLimits.errors.${formError}`)}</ErrorText> : null}
        {setBudget.isError ? <ErrorText>{errorMessage(setBudget.error)}</ErrorText> : null}
        {saved ? (
          <Text accessibilityRole="alert" className="text-sm text-slate-900">
            {t("aiLimits.saved")}
          </Text>
        ) : null}
        <Btn primary busy={setBudget.isPending} label={t("aiLimits.save")} onPress={save} />
      </View>
    </View>
  );
}
