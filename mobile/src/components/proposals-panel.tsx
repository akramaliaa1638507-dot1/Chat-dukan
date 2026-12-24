import type { ProposalItem, ShopMembership } from "@chatdukan/shared";
import {
  canDecideProposals,
  failureReasonKey,
  inputLines,
  minorToText,
  splitProposals,
} from "@chatdukan/shared";
import {
  useActiveShop,
  useDecideProposal,
  useProposals,
  useProposalsRealtime,
} from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import { Text, View } from "react-native";
import { Btn, ErrorText } from "./ui";

/**
 * The approval inbox on the phone (phase 88), same hooks, rules and texts as the web screen (phase 87). Needs ai.use to see it; approving and
 * rejecting need ai.approve (the server decides again on every call, and for approving it also checks the permission of the action itself).
 * Every text, including the summary and the input, is shown as text. Approving asks first, because the action then runs. The list keeps itself
 * fresh through the live channel of the shop's proposals (phase 86) and asks again by itself when that channel is down.
 */
export function ProposalsPanel() {
  const { activeShop } = useActiveShop();
  if (!activeShop || !activeShop.permissions.includes("ai.use")) return null;
  return <Proposals shop={activeShop} />;
}

function Proposals({ shop }: { shop: ShopMembership }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const canDecide = canDecideProposals(shop.permissions);
  useProposalsRealtime(shop.id, true);
  const list = useProposals(shop.id);
  const decide = useDecideProposal(shop.id);
  const [askId, setAskId] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  if (list.isPending)
    return <Text className="mt-2 text-sm text-slate-700">{t("aiProposals.loading")}</Text>;
  if (list.error) return <ErrorText>{errorMessage(list.error)}</ErrorText>;

  const { waiting, history } = splitProposals(list.data.items);
  const date = (iso: string) => new Date(iso).toLocaleString();

  const details = (p: ProposalItem) => (
    <View className="gap-1">
      <Btn
        label={t("aiProposals.details")}
        onPress={() => setOpenId(openId === p.id ? null : p.id)}
      />
      {openId === p.id ? (
        <View className="gap-1">
          <Text className="text-xs text-slate-500">{p.tool_key}</Text>
          {inputLines(p.input).map((l) => (
            <Text key={l.name} className="text-sm text-slate-700">{`${l.name}: ${l.value}`}</Text>
          ))}
        </View>
      ) : null}
    </View>
  );

  return (
    <View className="mt-6 gap-3">
      <Text className="text-base font-semibold text-slate-900">{t("aiProposals.title")}</Text>
      <Text className="text-sm text-slate-600">{t("aiProposals.note")}</Text>

      <Text className="text-sm font-semibold text-slate-900">{t("aiProposals.waitingTitle")}</Text>
      {waiting.length === 0 ? (
        <Text className="text-sm text-slate-600">{t("aiProposals.emptyWaiting")}</Text>
      ) : (
        <View className="rounded border border-slate-200">
          {waiting.map((p) => (
            <View key={p.id} className="gap-2 border-b border-slate-200 px-3 py-3">
              <Text className="text-sm font-medium text-slate-900">{p.summary}</Text>
              <PriceChangeLine p={p} />
              {details(p)}
              <Text className="text-sm text-slate-500">
                {t("aiProposals.asked", { date: date(p.created_at) })}
              </Text>
              <Text className="text-sm text-amber-700">
                {t("aiProposals.expires", { date: date(p.expires_at) })}
              </Text>
              {canDecide && askId !== p.id ? (
                <View className="flex-row flex-wrap gap-2">
                  <Btn
                    primary
                    busy={decide.isPending}
                    label={t("aiProposals.approve")}
                    onPress={() => setAskId(p.id)}
                  />
                  <Btn
                    busy={decide.isPending}
                    label={t("aiProposals.reject")}
                    onPress={() => decide.mutate({ proposalId: p.id, decision: "reject" })}
                  />
                </View>
              ) : null}
              {canDecide && askId === p.id ? (
                <View accessibilityRole="alert" className="gap-2">
                  <Text className="text-sm text-slate-900">{t("aiProposals.approveAsk")}</Text>
                  <View className="flex-row flex-wrap gap-2">
                    <Btn
                      primary
                      busy={decide.isPending}
                      label={
                        decide.isPending
                          ? t("aiProposals.working")
                          : t("aiProposals.approveConfirm")
                      }
                      onPress={() =>
                        decide.mutate(
                          { proposalId: p.id, decision: "approve" },
                          { onSettled: () => setAskId(null) },
                        )
                      }
                    />
                    <Btn
                      busy={decide.isPending}
                      label={t("aiProposals.cancel")}
                      onPress={() => setAskId(null)}
                    />
                  </View>
                </View>
              ) : null}
            </View>
          ))}
        </View>
      )}
      {!canDecide && waiting.length > 0 ? (
        <Text className="text-sm text-slate-600">{t("aiProposals.readOnly")}</Text>
      ) : null}
      {decide.error ? <ErrorText>{errorMessage(decide.error)}</ErrorText> : null}

      <Text className="text-sm font-semibold text-slate-900">{t("aiProposals.historyTitle")}</Text>
      {history.length === 0 ? (
        <Text className="text-sm text-slate-600">{t("aiProposals.emptyHistory")}</Text>
      ) : (
        <View className="rounded border border-slate-200">
          {history.map((p) => (
            <View key={p.id} className="gap-1 border-b border-slate-200 px-3 py-3">
              <Text className="text-sm text-slate-900">{p.summary}</Text>
              <Text className="text-sm font-medium text-slate-900">
                {t(`aiProposals.status.${p.status === "proposed" ? "expired" : p.status}`)}
              </Text>
              {p.status === "failed" ? (
                <Text className="text-sm text-red-700">
                  {t(`aiProposals.reasons.${failureReasonKey(p.status_reason)}`)}
                </Text>
              ) : null}
              {p.status === "expired" || p.status === "proposed" ? (
                <Text className="text-sm text-slate-600">{t("aiProposals.expiredNote")}</Text>
              ) : null}
              {details(p)}
              <Text className="text-sm text-slate-500">
                {t("aiProposals.asked", { date: date(p.created_at) })}
              </Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

/** Phase 145: for a price change, the product and variant names and the price (old, when it is still known, then new), as plain Text. The names are written by the shop. */
function PriceChangeLine({ p }: { p: ProposalItem }) {
  const c = p.price_change;
  if (!c) return null;
  const show = (m: number): string =>
    c.currency ? `${minorToText(m, c.currency)} ${c.currency}` : String(m);
  return (
    <Text className="text-sm text-slate-900">
      {c.product_name} · {c.variant_name}:{" "}
      {c.old_price_minor !== null ? `${show(c.old_price_minor)} → ` : ""}
      <Text className="font-medium">{show(c.new_price_minor)}</Text>
    </Text>
  );
}
