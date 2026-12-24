import type { MemoryKind, ShopMembership } from "@chatdukan/shared";
import { MEMORY_KINDS, MEMORY_LIMITS, checkMemoryText } from "@chatdukan/shared";
import {
  useActiveShop,
  useAddMemory,
  useDeleteMemory,
  useMemoryItems,
  useUpdateMemory,
} from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import { Text, TextInput, View } from "react-native";
import { Btn, Choice, ErrorText, inputClass } from "./ui";

/**
 * The assistant memory on the phone (phase 33B-3f), same hooks, rules and texts as the web screen. Needs ai.use to see it; adding, renewing and
 * deleting need ai.manage (the server decides again on every call). The text is shown as text. The check before sending is the shared check.
 */
export function MemoryPanel() {
  const { activeShop } = useActiveShop();
  if (!activeShop || !activeShop.permissions.includes("ai.use")) return null;
  return <Memory shop={activeShop} />;
}

function Memory({ shop }: { shop: ShopMembership }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const canManage = shop.permissions.includes("ai.manage");
  const items = useMemoryItems(shop.id);
  const add = useAddMemory(shop.id);
  const update = useUpdateMemory(shop.id);
  const remove = useDeleteMemory(shop.id);
  const [kind, setKind] = useState<MemoryKind>("business_fact");
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [askId, setAskId] = useState<string | null>(null);

  if (items.isPending)
    return <Text className="mt-2 text-sm text-slate-700">{t("aiMemory.loading")}</Text>;
  if (items.error) return <ErrorText>{errorMessage(items.error)}</ErrorText>;

  const submit = () => {
    const checked = checkMemoryText(text);
    if (!checked.ok) {
      setProblem(checked.problem);
      return;
    }
    setProblem(null);
    add.mutate({ kind, content: checked.text }, { onSuccess: () => setText("") });
  };

  return (
    <View className="mt-6 gap-3">
      <Text className="text-base font-semibold text-slate-900">{t("aiMemory.title")}</Text>
      <Text className="text-sm text-slate-600">{t("aiMemory.note")}</Text>
      <Text className="text-sm text-slate-500">
        {t("aiMemory.full", {
          count: items.data.items.filter((i) => !i.expired).length,
          max: items.data.max_items,
        })}
      </Text>
      {items.data.items.length === 0 ? (
        <Text className="text-sm text-slate-600">{t("aiMemory.empty")}</Text>
      ) : (
        <View className="rounded border border-slate-200">
          {items.data.items.map((i) => (
            <View key={i.id} className="gap-1 border-b border-slate-200 px-3 py-3">
              <Text className="text-xs text-slate-500">{t(`aiMemory.kinds.${i.kind}`)}</Text>
              <Text className="text-sm text-slate-900">{i.content}</Text>
              <Text className={`text-sm ${i.expired ? "text-amber-700" : "text-slate-500"}`}>
                {i.expired
                  ? t("aiMemory.expired")
                  : t("aiMemory.expires", { date: new Date(i.expires_at).toLocaleDateString() })}
              </Text>
              {canManage && askId !== i.id ? (
                <View className="flex-row flex-wrap gap-2">
                  <Btn
                    busy={update.isPending}
                    label={t("aiMemory.renew")}
                    onPress={() => update.mutate({ itemId: i.id, body: { renew: true } })}
                  />
                  <Btn label={t("aiMemory.delete")} onPress={() => setAskId(i.id)} />
                </View>
              ) : null}
              {canManage && askId === i.id ? (
                <View accessibilityRole="alert" className="gap-2">
                  <Text className="text-sm text-slate-900">{t("aiMemory.deleteAsk")}</Text>
                  <View className="flex-row flex-wrap gap-2">
                    <Btn
                      primary
                      busy={remove.isPending}
                      label={t("aiMemory.deleteConfirm")}
                      onPress={() => remove.mutate(i.id, { onSuccess: () => setAskId(null) })}
                    />
                    <Btn label={t("aiMemory.cancel")} onPress={() => setAskId(null)} />
                  </View>
                </View>
              ) : null}
            </View>
          ))}
        </View>
      )}
      {update.error || remove.error ? (
        <ErrorText>{errorMessage(update.error ?? remove.error)}</ErrorText>
      ) : null}
      {canManage ? (
        <View className="gap-2">
          <Choice
            label={t("aiMemory.kind")}
            value={kind}
            options={MEMORY_KINDS.map((k) => ({ value: k, label: t(`aiMemory.kinds.${k}`) }))}
            onChange={(v) => setKind(v as MemoryKind)}
          />
          <Text className="text-sm text-slate-700">{t("aiMemory.textLabel")}</Text>
          <TextInput
            value={text}
            onChangeText={(v) => {
              setText(v);
              setProblem(null);
            }}
            multiline
            maxLength={MEMORY_LIMITS.maxTextLength}
            accessibilityLabel={t("aiMemory.textLabel")}
            className={`${inputClass} min-h-20`}
          />
          <Text className="text-sm text-slate-500">
            {t("aiMemory.counter", { count: text.length, max: MEMORY_LIMITS.maxTextLength })}
          </Text>
          {problem ? <ErrorText>{t(`aiMemory.problems.${problem}`)}</ErrorText> : null}
          {add.error ? <ErrorText>{errorMessage(add.error)}</ErrorText> : null}
          <Btn
            primary
            busy={add.isPending || text.trim() === ""}
            label={add.isPending ? t("aiMemory.adding") : t("aiMemory.add")}
            onPress={submit}
          />
        </View>
      ) : (
        <Text className="text-sm text-slate-600">{t("aiMemory.readOnly")}</Text>
      )}
    </View>
  );
}
