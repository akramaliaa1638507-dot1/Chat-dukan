"use client";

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

const button = "rounded bg-slate-900 px-3 py-1 text-white disabled:opacity-50";
const plainButton = "rounded border border-slate-300 px-3 py-1 disabled:opacity-50";

/** The instruction box (phase 30): the free text for the customer chat AI. Reading needs ai.manage; approving and switching on and off need ai.approve (the server decides). */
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

  // The editor shows the saved text of the working version; with none, the live text is the starting point of a new version.
  const sourceId = state.working?.id ?? "new";
  const sourceText =
    working.data?.content ?? (state.working === null ? (active.data?.content ?? "") : null);
  useEffect(() => {
    if (sourceText !== null && loadedFor !== sourceId) {
      setText(sourceText);
      setLoadedFor(sourceId);
    }
  }, [sourceId, sourceText, loadedFor]);

  if (list.isPending) return <p className="mt-6 text-sm">{t("instructions.loading")}</p>;
  if (list.isError)
    return (
      <p role="alert" className="mt-6 text-sm text-red-700">
        {errorMessage(list.error)}
      </p>
    );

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
    <section className="mt-6 flex flex-col gap-3 text-sm">
      <p className="text-slate-600">{t("instructions.intro")}</p>
      <p className="text-slate-600">{t("instructions.safety")}</p>
      <p className="font-medium">
        {state.active
          ? t("instructions.live", { version: state.active.version })
          : t("instructions.notLive")}
      </p>
      {w && (
        <p>
          {t("instructions.workingTitle", { version: w.version })}:{" "}
          {t(`instructions.status.${w.status}`)}
        </p>
      )}

      {(editable || w !== null || state.active !== null) && (
        <label className="flex flex-col gap-1">
          {t("instructions.textLabel")}
          <textarea
            value={text}
            readOnly={!editable}
            onChange={(e) => setText(e.target.value)}
            rows={12}
            className="rounded border border-slate-300 px-2 py-1 read-only:bg-slate-50"
          />
          <span className={len.tooLong ? "text-xs text-red-700" : "text-xs text-slate-500"}>
            {t("instructions.counter", { used: len.used, max: INSTRUCTION_MAX })}
          </span>
        </label>
      )}
      {editable && len.tooLong && (
        <p role="alert" className="text-red-700">
          {t("instructions.tooLong")}
        </p>
      )}

      {w?.status === "evaluating" && lastRun && (
        <p role="status">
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
        </p>
      )}

      {asking && (
        <label className="flex flex-col gap-1">
          {t("instructions.switchOffReason")}
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={300}
            className="rounded border border-slate-300 px-2 py-1"
          />
        </label>
      )}

      {moves.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {moves.map((m, i) => (
            <button
              key={m}
              type="button"
              className={i === 0 && m !== "switch_off" ? button : plainButton}
              disabled={blocked(m)}
              onClick={() => doMove(m)}
            >
              {act.isPending ? t("instructions.working") : label(m)}
            </button>
          ))}
        </div>
      ) : (
        <p className="text-slate-600">{t("instructions.readOnly")}</p>
      )}

      {act.isError && (
        <p role="alert" className="text-red-700">
          {errorMessage(act.error)}
        </p>
      )}
      {done && !act.isError && <p role="status">{done}</p>}
    </section>
  );
}
