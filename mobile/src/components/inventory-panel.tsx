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
import { Pressable, Text, TextInput, View } from "react-native";

const PAGE = 50;

/** Stock per variant (phase 15), same rules and shared helpers as the web screen. Changing needs inventory.adjust. */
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

  const open = openId ? (list.data?.items.find((i) => i.variant_id === openId) ?? null) : null;
  if (open)
    return (
      <StockDetail shop={shop} item={open} canAdjust={canAdjust} onBack={() => setOpenId(null)} />
    );

  return (
    <View className="gap-3">
      <Text className="text-lg font-semibold text-slate-900">{t("inventory.title")}</Text>
      <TextInput
        value={search}
        onChangeText={(v) => {
          setSearch(v);
          setOffset(0);
        }}
        placeholder={t("inventory.search")}
        accessibilityLabel={t("inventory.search")}
        className="rounded border border-slate-300 px-2 py-2 text-sm text-slate-900"
      />
      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked: outOnly }}
        onPress={() => {
          setOutOnly(!outOnly);
          setOffset(0);
        }}
        className="flex-row items-center gap-2"
      >
        <Text className="text-sm text-slate-900">{outOnly ? "☑" : "☐"}</Text>
        <Text className="text-sm text-slate-900">{t("inventory.outOfStockOnly")}</Text>
      </Pressable>
      {list.isPending && <Text className="text-sm text-slate-700">{t("inventory.loading")}</Text>}
      {list.isError && (
        <Text accessibilityRole="alert" className="text-sm text-red-700">
          {errorMessage(list.error)}
        </Text>
      )}
      {list.data && list.data.items.length === 0 && (
        <Text className="text-sm text-slate-600">{t("inventory.empty")}</Text>
      )}
      <View className="rounded border border-slate-200">
        {list.data?.items.map((i) => (
          <Pressable
            key={i.variant_id}
            accessibilityRole="button"
            onPress={() => setOpenId(i.variant_id)}
            className="gap-1 border-b border-slate-200 p-3"
          >
            <Text className="text-sm font-medium text-slate-900">
              {i.product_name} · {i.variant_name}
              {i.sku ? ` (${i.sku})` : ""}
            </Text>
            <Text className="text-sm text-slate-600">
              {i.counted
                ? `${t("inventory.available")}: ${stockNumberText(i.available, i18n.language)} ${i.unit_code}`
                : t("inventory.notCounted")}
              {i.counted && i.reserved > 0
                ? ` · ${t("inventory.reserved")}: ${stockNumberText(i.reserved, i18n.language)}`
                : ""}
              {i.available <= 0 ? ` · ${t("inventory.outOfStock")}` : ""}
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
    <View className="gap-4">
      <Btn label={t("inventory.back")} onPress={onBack} />
      <Text className="text-lg font-semibold text-slate-900">
        {item.product_name} · {item.variant_name}
      </Text>
      <View className="flex-row gap-3 rounded border border-slate-200 p-3">
        <View className="flex-1">
          <Text className="text-sm text-slate-600">{t("inventory.onHand")}</Text>
          <Text className="text-base font-medium text-slate-900">
            {item.counted ? `${n(item.on_hand)} ${item.unit_code}` : "-"}
          </Text>
        </View>
        <View className="flex-1">
          <Text className="text-sm text-slate-600">{t("inventory.reserved")}</Text>
          <Text className="text-base font-medium text-slate-900">{n(item.reserved)}</Text>
        </View>
        <View className="flex-1">
          <Text className="text-sm text-slate-600">{t("inventory.available")}</Text>
          <Text className="text-base font-medium text-slate-900">{n(item.available)}</Text>
        </View>
      </View>
      {!item.counted && <Text className="text-sm text-slate-600">{t("inventory.notCounted")}</Text>}

      {canAdjust && (
        <View className="gap-3">
          <Text className="font-semibold text-slate-900">{t("inventory.change")}</Text>
          <View className="flex-row flex-wrap gap-2">
            {(["add", "remove", "set"] as StockMode[]).map((m) => (
              <Pressable
                key={m}
                accessibilityRole="button"
                accessibilityState={{ selected: draft.mode === m }}
                onPress={() => setDraft({ ...draft, mode: m, reason: reasonForMode(m) })}
                className={`rounded border px-3 py-2 ${draft.mode === m ? "border-slate-900 bg-slate-900" : "border-slate-300"}`}
              >
                <Text className={`text-sm ${draft.mode === m ? "text-white" : "text-slate-900"}`}>
                  {t(`inventory.modes.${m}`)}
                </Text>
              </Pressable>
            ))}
          </View>
          <View className="gap-1">
            <Text className="text-sm text-slate-700">
              {t("inventory.quantity")} ({item.unit_code})
            </Text>
            <TextInput
              value={draft.quantityText}
              onChangeText={(v) => setDraft({ ...draft, quantityText: v })}
              keyboardType="decimal-pad"
              className="rounded border border-slate-300 px-2 py-2 text-sm text-slate-900"
            />
          </View>
          <Text className="text-sm text-slate-600">
            {t("inventory.reason")}: {t(`inventory.reasons.${draft.reason}`)}
          </Text>
          <View className="gap-1">
            <Text className="text-sm text-slate-700">{t("inventory.note")}</Text>
            <TextInput
              value={draft.note}
              onChangeText={(v) => setDraft({ ...draft, note: v })}
              maxLength={200}
              className="rounded border border-slate-300 px-2 py-2 text-sm text-slate-900"
            />
          </View>
          <Text className="text-sm text-slate-600">{t("inventory.hint")}</Text>
          {fieldError && (
            <Text accessibilityRole="alert" className="text-sm text-red-700">
              {t("errors.validation_error")}
            </Text>
          )}
          {adjust.isError && (
            <Text accessibilityRole="alert" className="text-sm text-red-700">
              {errorMessage(adjust.error)}
            </Text>
          )}
          {done && (
            <Text className="text-sm text-slate-900">
              {t(done === "saved" ? "inventory.saved" : "inventory.repeated")}
            </Text>
          )}
          <Btn
            primary
            busy={adjust.isPending}
            label={adjust.isPending ? t("inventory.saving") : t("inventory.save")}
            onPress={save}
          />
        </View>
      )}

      <View className="gap-2">
        <Text className="font-semibold text-slate-900">{t("inventory.history")}</Text>
        {movements.data && movements.data.movements.length === 0 && (
          <Text className="text-sm text-slate-600">{t("inventory.noHistory")}</Text>
        )}
        <View className="rounded border border-slate-200">
          {movements.data?.movements.map((m) => {
            const change = m.delta_on_hand !== 0 ? m.delta_on_hand : m.delta_reserved;
            return (
              <View key={m.id} className="gap-1 border-b border-slate-200 p-3">
                <Text className="text-sm font-medium text-slate-900">
                  {t(`inventory.movement.${m.reason}`)}: {change > 0 ? "+" : ""}
                  {n(change)}
                </Text>
                <Text className="text-sm text-slate-600">
                  {t("inventory.onHand")}: {n(m.on_hand_after)} · {t("inventory.reserved")}:{" "}
                  {n(m.reserved_after)} · {t(`inventory.sources.${m.source}`)} ·{" "}
                  {new Date(m.created_at).toLocaleString(i18n.language)}
                </Text>
                {m.note ? <Text className="text-sm text-slate-600">{m.note}</Text> : null}
              </View>
            );
          })}
        </View>
      </View>
    </View>
  );
}
