import {
  ASSISTANT_TOOL_CATALOG,
  canManageAssistant,
  limitCeilingOf,
  limitNamesOf,
  minorToText,
  parseCashText,
  parseCountText,
} from "@chatdukan/shared";
import type { AssistantSetupResponse, ShopMembership } from "@chatdukan/shared";
import {
  useActiveShop,
  useAssistantSetup,
  useSetAssistant,
  useSetAssistantTool,
} from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import { Text, TextInput, View } from "react-native";
import { Btn, Check, Choice, ErrorText, inputClass } from "./ui";

const STATUSES = ["active", "paused", "disabled"] as const;
const LEVELS = [0, 1, 2, 3] as const;
const toolText = (key: string): string => key.replace(".", "_");
/** The text of a limit box by limit name: money, notes per day, handoffs per day, units per correction, or follow-ups per day (phases 132, 135, 137, 139, 142). */
const limitKey = (name: string, part: "Label" | "Hint"): string =>
  name === "max_amount_minor"
    ? `assistantSetup.limit${part}`
    : name === "max_notes_per_day"
      ? `assistantSetup.limit${part}Notes`
      : name === "max_units_per_correction"
        ? `assistantSetup.limit${part}Units`
        : name === "max_followups_per_day"
          ? `assistantSetup.limit${part}Followups`
          : `assistantSetup.limit${part}Handoffs`;

/**
 * Assistant set-up on the phone (phase 129), the same rules as the web section (phase 126): switch the shop's assistant on, paused or off, choose how much it may do (read only, read and
 * draft, or act within a limit, level 2 since phase 133) and give it tools from a fixed list. A tool with a limit (the refund request) is turned on together with the largest amount it may ask for,
 * typed in whole currency units like on the web (phase 132). Only for people with ai.manage; the server and the database check every change. Written, not run, not tried on a device (brief item 450).
 */
export function AssistantSetupPanel() {
  const { activeShop } = useActiveShop();
  if (
    !activeShop ||
    activeShop.status === "onboarding" ||
    !canManageAssistant(activeShop.permissions)
  )
    return null;
  return <Setup shop={activeShop} />;
}

function Setup({ shop }: { shop: ShopMembership }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const setup = useAssistantSetup(shop.id);
  return (
    <View className="gap-3">
      <Text className="text-lg font-semibold text-slate-900">{t("assistantSetup.title")}</Text>
      <Text className="text-sm text-slate-700">{t("assistantSetup.intro")}</Text>
      {setup.isPending && (
        <Text className="text-sm text-slate-700">{t("assistantSetup.loading")}</Text>
      )}
      {setup.isError && <ErrorText>{errorMessage(setup.error)}</ErrorText>}
      {/* The key changes when the server's version of the assistant changes, so the form starts again from what the server holds. */}
      {setup.data && (
        <SetupForm key={setup.data.assistant?.config_version ?? 0} shop={shop} data={setup.data} />
      )}
    </View>
  );
}

function SetupForm({ shop, data }: { shop: ShopMembership; data: AssistantSetupResponse }) {
  const [status, setStatus] = useState<(typeof STATUSES)[number]>(
    data.assistant?.status ?? "active",
  );
  const [level, setLevel] = useState<(typeof LEVELS)[number]>(
    data.assistant?.autonomy_level === 0
      ? 0
      : data.assistant?.autonomy_level === 2
        ? 2
        : data.assistant?.autonomy_level === 3
          ? 3
          : 1,
  );
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const save = useSetAssistant(shop.id);
  const tool = useSetAssistantTool(shop.id);
  const exists = data.assistant !== null;
  const unchanged = data.assistant?.status === status && data.assistant?.autonomy_level === level;
  const failure = save.isError ? save.error : tool.isError ? tool.error : null;

  return (
    <View className="gap-4">
      {!exists && <Text className="text-sm text-slate-700">{t("assistantSetup.notSetUp")}</Text>}
      <Choice
        label={t("assistantSetup.statusTitle")}
        value={status}
        onChange={(v) => setStatus(v as (typeof STATUSES)[number])}
        options={STATUSES.map((s) => ({ value: s, label: t(`assistantSetup.statusName.${s}`) }))}
      />
      <Choice
        label={t("assistantSetup.levelTitle")}
        value={String(level)}
        onChange={(v) => setLevel(v === "0" ? 0 : v === "2" ? 2 : v === "3" ? 3 : 1)}
        options={LEVELS.map((l) => ({
          value: String(l),
          label: t(`assistantSetup.levelName.${l}`),
        }))}
      />
      <Btn
        primary
        busy={save.isPending || (exists && unchanged)}
        label={save.isPending ? t("assistantSetup.saving") : t("assistantSetup.save")}
        onPress={() => save.mutate({ status, autonomy_level: level })}
      />
      <View className="gap-2">
        <Text className="font-medium text-slate-900">{t("assistantSetup.toolsTitle")}</Text>
        {!exists && (
          <Text className="text-sm text-slate-700">{t("assistantSetup.setUpFirst")}</Text>
        )}
        {ASSISTANT_TOOL_CATALOG.map((c) => {
          const row = data.tools.find((x) => x.key === c.key);
          const on = row?.enabled ?? false;
          const min = row?.min_autonomy ?? 0;
          const needsLevel = data.assistant !== null && data.assistant.autonomy_level < min;
          const hint = row?.usable
            ? t("assistantSetup.ready")
            : on
              ? data.assistant?.status !== "active"
                ? t("assistantSetup.needsOn")
                : needsLevel
                  ? t(
                      min >= 3
                        ? "assistantSetup.needsLevel3"
                        : min >= 2
                          ? "assistantSetup.needsLevel2"
                          : "assistantSetup.needsLevel",
                    )
                  : t("assistantSetup.needsLimit")
              : null;
          const name = t(`assistantSetup.tool.${toolText(c.key)}`);
          if (limitNamesOf(c.key).length > 0) {
            return (
              <LimitedToolRow
                key={c.key}
                name={name}
                riskText={t(`assistantSetup.risk.${c.risk_class}`)}
                hint={hint}
                on={on}
                limitName={limitNamesOf(c.key)[0] ?? ""}
                stored={row?.limits[limitNamesOf(c.key)[0] ?? ""] ?? null}
                currency={data.currency}
                exists={exists}
                busy={tool.isPending}
                onTurnOff={() => tool.mutate({ toolKey: c.key, enabled: false })}
                onSave={(value) =>
                  tool.mutate({
                    toolKey: c.key,
                    enabled: true,
                    limits: { [limitNamesOf(c.key)[0] ?? ""]: value },
                  })
                }
              />
            );
          }
          return (
            <View key={c.key} className="gap-1 border-t border-slate-200 pt-2">
              <Check
                label={name}
                checked={on}
                onChange={(v) => {
                  if (exists && !tool.isPending) tool.mutate({ toolKey: c.key, enabled: v });
                }}
              />
              <Text className="text-xs text-slate-600">
                {t(`assistantSetup.risk.${c.risk_class}`)}
                {hint ? ` · ${hint}` : ""}
              </Text>
            </View>
          );
        })}
      </View>
      {failure && <ErrorText>{errorMessage(failure)}</ErrorText>}
    </View>
  );
}

/**
 * A tool with a limit on the phone (phase 133), the same behaviour as the web row: the check turns it on or off, the amount box shows while it is on or being turned on, "Save limit" sends
 * the amount with enabled true, unchecking a granted tool sends enabled false only (the server clears the limit). The person types whole currency units; `parseCashText` makes minor units.
 */
function LimitedToolRow(p: {
  name: string;
  riskText: string;
  hint: string | null;
  on: boolean;
  limitName: string;
  stored: number | null;
  currency: string | null;
  exists: boolean;
  busy: boolean;
  onTurnOff: () => void;
  onSave: (value: number) => void;
}) {
  const { t } = useTranslation();
  const isMoney = p.limitName === "max_amount_minor";
  const [wantOn, setWantOn] = useState(p.on);
  const [text, setText] = useState(
    p.stored === null
      ? ""
      : isMoney
        ? p.currency
          ? minorToText(p.stored, p.currency)
          : ""
        : String(p.stored),
  );
  const [bad, setBad] = useState(false);
  const open = p.on || wantOn;
  const save = (): void => {
    const value = isMoney
      ? p.currency
        ? parseCashText(text, p.currency)
        : null
      : parseCountText(text, limitCeilingOf(p.limitName));
    if (value === null || value < 1) {
      setBad(true);
      return;
    }
    setBad(false);
    p.onSave(value);
  };
  return (
    <View className="gap-1 border-t border-slate-200 pt-2">
      <Check
        label={p.name}
        checked={open}
        onChange={(v) => {
          if (!p.exists || p.busy) return;
          setWantOn(v);
          setBad(false);
          if (!v && p.on) p.onTurnOff();
        }}
      />
      <Text className="text-xs text-slate-600">
        {p.riskText}
        {p.hint ? ` · ${p.hint}` : ""}
      </Text>
      {open && (
        <View className="gap-1">
          <Text className="text-xs text-slate-600">
            {t(limitKey(p.limitName, "Label"))}
            {isMoney && p.currency ? ` (${p.currency})` : ""}
          </Text>
          {isMoney && !p.currency && (
            <Text className="text-xs text-slate-700">{t("assistantSetup.limitNoCurrency")}</Text>
          )}
          <TextInput
            value={text}
            onChangeText={(v) => {
              setText(v);
              setBad(false);
            }}
            editable={!isMoney || p.currency !== null}
            keyboardType="decimal-pad"
            className={inputClass}
          />
          {bad && <ErrorText>{t("assistantSetup.limitBad")}</ErrorText>}
          <Text className="text-xs text-slate-600">{t(limitKey(p.limitName, "Hint"))}</Text>
          <Btn
            busy={p.busy || (isMoney && !p.currency)}
            label={t("assistantSetup.limitSave")}
            onPress={save}
          />
        </View>
      )}
    </View>
  );
}
