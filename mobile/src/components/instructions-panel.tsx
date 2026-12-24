import type { ShopMembership } from "@chatdukan/shared";
import {
  INSTRUCTION_BOX,
  INSTRUCTION_MAX,
  instructionBoxState,
  instructionLength,
  instructionMoves,
} from "@chatdukan/shared";
import type { InstructionMove, LastCheck } from "@chatdukan/shared";
import { useActiveShop, usePrompt, usePromptAction, usePrompts } from "@chatdukan/shared/hooks";
import type { PromptAction } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useEffect, useState } from "react";
import { Text, TextInput, View } from "react-native";
import { Btn, ErrorText, inputClass } from "./ui";

/** The instruction box (phase 30), same moves as the web page (`instructionMoves` is shared). Reading needs ai.manage; approving and switching on and off need ai.approve (the server decides). */
export function InstructionsPanel() {
  const { activeShop } = useActiveShop();
  if (!activeShop || !activeShop.permissions.includes("ai.manage")) return null;
  return <Instructions shop={activeShop} />;
}

function Instructions({ shop }: { shop: ShopMembership }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const list = usePrompts(shop.id);
  const act = usePromptAction(shop.id, INSTRUCTION_BOX);
  const state = instructionBoxState(list.data?.prompts ?? []);
  const working = usePrompt(shop.id, state.working?.id ?? null);
  const active = usePrompt(shop.id, state.active?.id ?? null);

  const [text, setText] = useState("");
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [asking, setAsking] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  const sourceId = state.working?.id ?? "new";
  const sourceText =
    working.data?.content ?? (state.working === null ? (active.data?.content ?? "") : null);
  useEffect(() => {
    if (sourceText !== null && loadedFor !== sourceId) {
      setText(sourceText);
      setLoadedFor(sourceId);
    }
  }, [sourceId, sourceText, loadedFor]);

  if (list.isPending)
    return <Text className="mt-2 text-sm text-slate-700">{t("instructions.loading")}</Text>;
  if (list.isError) return <ErrorText>{errorMessage(list.error)}</ErrorText>;

  const lastRun = working.data?.eval_runs[0] ?? null;
  const lastCheck: LastCheck = lastRun ? lastRun.outcome : null;
  const moves = instructionMoves(
    state,
    {
      canManage: shop.permissions.includes("ai.manage"),
      canApprove: shop.permissions.includes("ai.approve"),
    },
    lastCheck,
  );
  const len = instructionLength(text);
  const w = state.working;
  const editable =
    w === null ? moves.includes("start_new") : w.status === "draft" && moves.includes("save");
  const saved = working.data?.content ?? (w === null ? (active.data?.content ?? "") : "");
  const dirty = text !== saved;

  const run = (a: PromptAction, message: string, after?: () => void) => {
    setDone(null);
    act.mutate(a, {
      onSuccess: () => {
        setDone(message);
        after?.();
      },
    });
  };
  const saveAction = (): PromptAction =>
    w === null ? { kind: "create", content: text } : { kind: "update", id: w.id, content: text };
  const doMove = (m: InstructionMove) => {
    if (m === "save" || m === "start_new")
      return run(saveAction(), t("instructions.saved"), () => setLoadedFor(null));
    if (m === "send_for_check" && w) {
      setDone(null);
      const send = () =>
        act.mutate(
          { kind: "submit", id: w.id },
          { onSuccess: () => setDone(t("instructions.sentForCheck")) },
        );
      if (dirty) act.mutate(saveAction(), { onSuccess: send });
      else send();
      return;
    }
    if (m === "back_to_editing" && w) return run({ kind: "revise", id: w.id }, "");
    if (m === "approve" && w) return run({ kind: "approve", id: w.id }, t("instructions.approved"));
    if (m === "switch_on" && w)
      return run({ kind: "activate", id: w.id }, t("instructions.switchedOn"));
    if (m === "roll_back" && state.rollback)
      return run({ kind: "activate", id: state.rollback.id }, t("instructions.switchedOn"));
    if (m === "switch_off" && state.active) {
      if (!asking) return setAsking(true);
      if (reason.trim().length === 0) return;
      return run(
        { kind: "retire", id: state.active.id, reason: reason.trim() },
        t("instructions.switchedOff"),
        () => {
          setAsking(false);
          setReason("");
        },
      );
    }
  };
  const label = (m: InstructionMove): string => {
    switch (m) {
      case "save":
        return t("instructions.save");
      case "start_new":
        return state.active ? t("instructions.startFromLive") : t("instructions.save");
      case "send_for_check":
        return t("instructions.sendForCheck");
      case "back_to_editing":
        return t("instructions.backToEditing");
      case "approve":
        return t("instructions.approve");
      case "switch_on":
        return t("instructions.switchOn");
      case "switch_off":
        return t("instructions.switchOff");
      case "roll_back":
        return t("instructions.rollBack");
    }
  };
  const blocked = (m: InstructionMove): boolean =>
    act.isPending ||
    ((m === "save" || m === "start_new" || m === "send_for_check") && (len.empty || len.tooLong)) ||
    (m === "switch_off" && asking && reason.trim().length === 0);

  return (
    <View className="mt-2 rounded border border-slate-200 p-4">
      <Text className="text-lg font-semibold text-slate-900">{t("instructions.title")}</Text>
      <Text className="mt-2 text-sm text-slate-600">{t("instructions.intro")}</Text>
      <Text className="mt-2 text-sm text-slate-600">{t("instructions.safety")}</Text>
      <Text className="mt-3 text-sm font-medium text-slate-900">
        {state.active
          ? t("instructions.live", { version: state.active.version })
          : t("instructions.notLive")}
      </Text>
      {w && (
        <Text className="mt-1 text-sm text-slate-900">
          {t("instructions.workingTitle", { version: w.version })}:{" "}
          {t(`instructions.status.${w.status}`)}
        </Text>
      )}

      {(editable || w !== null || state.active !== null) && (
        <View className="mt-3">
          <Text className="text-sm text-slate-900">{t("instructions.textLabel")}</Text>
          <TextInput
            value={text}
            onChangeText={setText}
            editable={editable}
            multiline
            numberOfLines={10}
            textAlignVertical="top"
            className={`${inputClass} min-h-40`}
          />
          <Text
            className={len.tooLong ? "mt-1 text-xs text-red-700" : "mt-1 text-xs text-slate-500"}
          >
            {t("instructions.counter", { used: len.used, max: INSTRUCTION_MAX })}
          </Text>
        </View>
      )}
      {editable && len.tooLong && <ErrorText>{t("instructions.tooLong")}</ErrorText>}

      {w?.status === "evaluating" && lastRun && (
        <Text className="mt-2 text-sm text-slate-900">
          {lastRun.outcome === "pending" && t("instructions.checkingNow")}
          {lastRun.outcome === "passed" &&
            t("instructions.checkPassed", {
              passed: lastRun.cases_passed,
              total: lastRun.cases_total,
            })}
          {lastRun.outcome === "failed" &&
            t("instructions.checkFailed", {
              passed: lastRun.cases_passed,
              total: lastRun.cases_total,
            })}
          {lastRun.outcome === "error" &&
            t("instructions.checkError", { reason: lastRun.error_reason ?? "?" })}
        </Text>
      )}

      {asking && (
        <View className="mt-3">
          <Text className="text-sm text-slate-900">{t("instructions.switchOffReason")}</Text>
          <TextInput
            value={reason}
            onChangeText={setReason}
            maxLength={300}
            className={inputClass}
          />
        </View>
      )}

      {moves.length > 0 ? (
        <View className="mt-3 gap-2">
          {moves.map((m, i) => (
            <Btn
              key={m}
              label={label(m)}
              primary={i === 0 && m !== "switch_off"}
              busy={act.isPending || blocked(m)}
              onPress={() => doMove(m)}
            />
          ))}
        </View>
      ) : (
        <Text className="mt-3 text-sm text-slate-600">{t("instructions.readOnly")}</Text>
      )}

      {act.isError && <ErrorText>{errorMessage(act.error)}</ErrorText>}
      {done && !act.isError && <Text className="mt-2 text-sm text-slate-900">{done}</Text>}
    </View>
  );
}
