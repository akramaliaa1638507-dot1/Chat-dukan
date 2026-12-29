"use client";

import { useAdminPlatformAgent, useSetAdminPlatformAgent } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import { Result, Text, button } from "./fields";

/** Phase 270: without an active platform agent every prompt check ends as `no_agent`. It also starts the company reports. */
export function Agent() {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const agent = useAdminPlatformAgent();
  const save = useSetAdminPlatformAgent();
  const [reason, setReason] = useState("");
  const on = agent.data?.status === "active";
  return (
    <section className="mt-6 border-t border-slate-200 pt-3">
      <h2 className="font-semibold">{t("adminAiSetup.agent")}</h2>
      {agent.isPending && <p>{t("billing.loading")}</p>}
      {agent.isError && <p role="alert" className="text-red-700">{errorMessage(agent.error)}</p>}
      {agent.data && (
        <>
          <p>{on ? t("adminAiSetup.agentOn") : t("adminAiSetup.agentOff")}</p>
          <p className="mt-1 text-amber-800">{t("adminAiSetup.agentNote")}</p>
          <Text label={t("adminAiSetup.reason")} max={300} value={reason} onChange={setReason} />
          <button type="button" className={button} disabled={save.isPending || reason.trim() === ""} onClick={() => save.mutate({ active: !on, reason: reason.trim() }, { onSuccess: () => setReason("") })}>
            {on ? t("adminAiSetup.agentStop") : t("adminAiSetup.agentStart")}
          </button>
          <Result done={save.isSuccess} error={save.error} />
        </>
      )}
    </section>
  );
}
