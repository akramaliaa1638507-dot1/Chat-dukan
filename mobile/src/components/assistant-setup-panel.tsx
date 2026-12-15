import { ASSISTANT_TOOL_CATALOG, canManageAssistant } from "@chatdukan/shared";
import type { AssistantSetupResponse, ShopMembership } from "@chatdukan/shared";
import { useActiveShop, useAssistantSetup, useSetAssistant, useSetAssistantTool } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import { Text, View } from "react-native";
import { Btn, Check, Choice, ErrorText } from "./ui";

const STATUSES = ["active", "paused", "disabled"] as const;
const LEVELS = [0, 1] as const;
const toolText = (key: string): string => key.replace(".", "_");

/**
 * Assistant set-up on the phone (phase 129), the same rules as the web section (phase 126): switch the shop's assistant on, paused or off, choose how much it may do (read only, or
 * read and draft) and give it tools from a fixed list. Only for people with ai.manage; the server and the database check every change. Written, not run, not tried on a device (brief item 450).
 */
export function AssistantSetupPanel() {
  const { activeShop } = useActiveShop();
  if (!activeShop || activeShop.status === "onboarding" || !canManageAssistant(activeShop.permissions)) return null;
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
      {setup.isPending && <Text className="text-sm text-slate-700">{t("assistantSetup.loading")}</Text>}
      {setup.isError && <ErrorText>{errorMessage(setup.error)}</ErrorText>}
      {/* The key changes when the server's version of the assistant changes, so the form starts again from what the server holds. */}
      {setup.data && <SetupForm key={setup.data.assistant?.config_version ?? 0} shop={shop} data={setup.data} />}
    </View>
  );
}

function SetupForm({ shop, data }: { shop: ShopMembership; data: AssistantSetupResponse }) {
  const [status, setStatus] = useState<(typeof STATUSES)[number]>(data.assistant?.status ?? "active");
  const [level, setLevel] = useState<(typeof LEVELS)[number]>(data.assistant?.autonomy_level === 0 ? 0 : 1);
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
      <Choice label={t("assistantSetup.statusTitle")} value={status} onChange={(v) => setStatus(v as (typeof STATUSES)[number])} options={STATUSES.map((s) => ({ value: s, label: t(`assistantSetup.statusName.${s}`) }))} />
      <Choice label={t("assistantSetup.levelTitle")} value={String(level)} onChange={(v) => setLevel(v === "0" ? 0 : 1)} options={LEVELS.map((l) => ({ value: String(l), label: t(`assistantSetup.levelName.${l}`) }))} />
      <Btn primary busy={save.isPending || (exists && unchanged)} label={save.isPending ? t("assistantSetup.saving") : t("assistantSetup.save")} onPress={() => save.mutate({ status, autonomy_level: level })} />
      <View className="gap-2">
        <Text className="font-medium text-slate-900">{t("assistantSetup.toolsTitle")}</Text>
        {!exists && <Text className="text-sm text-slate-700">{t("assistantSetup.setUpFirst")}</Text>}
        {ASSISTANT_TOOL_CATALOG.map((c) => {
          const row = data.tools.find((x) => x.key === c.key);
          const on = row?.enabled ?? false;
          const hint = row?.usable ? t("assistantSetup.ready") : on ? (data.assistant?.status !== "active" ? t("assistantSetup.needsOn") : t("assistantSetup.needsLevel")) : null;
          return (
            <View key={c.key} className="gap-1 border-t border-slate-200 pt-2">
              <Check label={t(`assistantSetup.tool.${toolText(c.key)}`)} checked={on} onChange={(v) => { if (exists && !tool.isPending) tool.mutate({ toolKey: c.key, enabled: v }); }} />
              <Text className="text-xs text-slate-600">{t(`assistantSetup.risk.${c.risk_class}`)}{hint ? ` · ${hint}` : ""}</Text>
            </View>
          );
        })}
      </View>
      {failure && <ErrorText>{errorMessage(failure)}</ErrorText>}
    </View>
  );
}
