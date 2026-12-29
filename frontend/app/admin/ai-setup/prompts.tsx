"use client";

import { promptActions, type AdminPromptDetail, type PromptAction } from "@chatdukan/shared";
import { useAdminPrompt, useAdminPrompts, useChangeAdminPrompt, useCreateAdminPrompt } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import { Result, Text, button, field } from "./fields";

const KINDS = ["customer_chat", "merchant_assistant", "company_assistant", "logistics_exception"] as const;
type Kind = (typeof KINDS)[number];
const ACTION = { submit: "adminAiSetup.submit", revise: "adminAiSetup.revise", approve: "adminAiSetup.approve", activate: "adminAiSetup.activate", retire: "adminAiSetup.retire" } as const satisfies Record<PromptAction, string>;

export function Prompts() {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const list = useAdminPrompts();
  const create = useCreateAdminPrompt();
  const [open, setOpen] = useState<string | null>(null);
  const [task, setTask] = useState("");
  const [kind, setKind] = useState<Kind>("customer_chat");
  const [content, setContent] = useState("");
  const [reason, setReason] = useState("");
  const ready = task !== "" && content.trim() !== "" && reason.trim() !== "";
  return (
    <section className="mt-6 border-t border-slate-200 pt-3">
      <h2 className="font-semibold">{t("adminAiSetup.prompts")}</h2>
      {list.isPending && <p>{t("billing.loading")}</p>}
      {list.isError && <p role="alert" className="text-red-700">{errorMessage(list.error)}</p>}
      {list.data?.prompts.length === 0 && <p>{t("adminAiSetup.noPrompts")}</p>}
      <ul>
        {list.data?.prompts.map((p) => (
          <li key={p.id}>
            <button type="button" className={button} dir="ltr" onClick={() => setOpen(open === p.id ? null : p.id)}>{p.task} · {p.agent_kind} · v{p.version} · {p.status}</button>
            {open === p.id && <Version id={p.id} />}
          </li>
        ))}
      </ul>
      <h3 className="mt-4 font-semibold">{t("adminAiSetup.newPrompt")}</h3>
      <label className="mt-2 block">{t("adminAiSetup.task")}
        <select className={field} dir="ltr" value={task} onChange={(e) => setTask(e.target.value)}>
          <option value="">{t("adminAiSetup.none")}</option>
          {list.data?.tasks.map((x) => <option key={x.task} value={x.task}>{x.task}</option>)}
        </select>
      </label>
      <label className="mt-2 block">{t("adminAiSetup.kind")}
        <select className={field} dir="ltr" value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
          {KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
        </select>
      </label>
      <label className="mt-2 block">{t("adminAiSetup.content")}
        <textarea className={field} dir="auto" rows={8} maxLength={20000} value={content} onChange={(e) => setContent(e.target.value)} />
      </label>
      <Text label={t("adminAiSetup.reason")} max={300} value={reason} onChange={setReason} />
      <button type="button" className={button} disabled={create.isPending || !ready} onClick={() => create.mutate({ task, agent_kind: kind, content, reason: reason.trim() }, { onSuccess: (saved) => { setContent(""); setOpen(saved.id); } })}>{t("adminAiSetup.create")}</button>
      <Result done={create.isSuccess} error={create.error} />
    </section>
  );
}

function Version({ id }: { id: string }) {
  const errorMessage = useErrorMessage();
  const { t } = useTranslation();
  const detail = useAdminPrompt(id);
  if (detail.isPending) return <p>{t("billing.loading")}</p>;
  if (detail.isError) return <p role="alert" className="text-red-700">{errorMessage(detail.error)}</p>;
  return <VersionBody key={detail.data.updated_at} prompt={detail.data} />;
}

function VersionBody({ prompt }: { prompt: AdminPromptDetail }) {
  const { t, i18n } = useTranslation();
  const change = useChangeAdminPrompt();
  const [content, setContent] = useState(prompt.content);
  const [reason, setReason] = useState("");
  const draft = prompt.status === "draft";
  const dirty = content !== prompt.content;
  const off = change.isPending || reason.trim() === "";
  return (
    <div className="mt-2 rounded border border-slate-200 p-3">
      <textarea className={field} dir="auto" rows={10} maxLength={20000} readOnly={!draft} aria-label={t("adminAiSetup.content")} value={content} onChange={(e) => setContent(e.target.value)} />
      <ul className="mt-2">
        {prompt.runs.map((run) => (
          <li key={run.created_at} dir="ltr">{new Date(run.created_at).toLocaleString(i18n.language)} · {run.outcome} · {run.cases_passed}/{run.cases_total}{run.error_reason ? ` · ${run.error_reason}` : ""}</li>
        ))}
      </ul>
      <Text label={t("adminAiSetup.reason")} max={300} value={reason} onChange={setReason} />
      {draft && <button type="button" className={`${button} me-2`} disabled={off || !dirty || content.trim() === ""} onClick={() => change.mutate({ id: prompt.id, action: "edit", content, reason: reason.trim() })}>{t("adminAiSetup.saveText")}</button>}
      {/* An unsaved text is never sent: save it first. */}
      {promptActions(prompt).map((action) => (
        <button key={action} type="button" className={`${button} me-2`} disabled={off || dirty} onClick={() => change.mutate({ id: prompt.id, action, reason: reason.trim() })}>{t(ACTION[action])}</button>
      ))}
      <Result done={change.isSuccess} error={change.error} />
    </div>
  );
}
